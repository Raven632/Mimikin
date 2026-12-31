// Версия этого файла (?v= в адресе, сервер ставит отпечаток его, чит-меню, «Играть вместе» и призраков) — с ней же грузим чит-меню:
// новая версия — новый адрес, и браузер не держит старое cheats.js
var __rpgFixesV = (function () { try { return new URL(document.currentScript.src).searchParams.get('v') || ''; } catch (e) { return ''; } })();

// ============================================================================
// 1. АБСОЛЮТНАЯ ИМИТАЦИЯ ANDROID И СИСТЕМНЫХ API (УБИЙЦА ОШИБОК)
// ============================================================================
window.process = window.process || {};
window.process.platform = window.process.platform || 'browser';
window.process.cwd = function() { return '/'; };
// Подписки на события процесса («exit», «SIGINT») в браузере ни к чему: у Hollow Spire
// плагин при старте вешал process.on("exit"), и без заглушки падал
['on', 'once', 'off', 'addListener', 'removeListener', 'removeAllListeners'].forEach(function (name) {
    if (typeof window.process[name] !== 'function') window.process[name] = function () { return window.process; };
});
if (typeof window.process.exit !== 'function') window.process.exit = function () {};

// ============================================================================
// --- ВЗЛОМЩИК STEAM  И АЧИВОК ---
// ============================================================================
window.CycloneSteam = {
    isSteamRunning: true,
    active: true,
    isSubscribedApp: function(appId) { 
        return true; // <-- Вот эта строчка ломает антипиратскую защиту
    },
    registerAchievement: function(){},
    getAchievement: function(){ return false; },
    setAchievement: function(){},
    clearAchievement: function(){}
};
window.Greenworks = { initAPI: function(){ return true; } };

// Плагин OrangeGreenworks (Hudell) без настоящего Steam отвечает isSubscribedApp:false, а проверка покупки при запуске
// (MadeWithMv.js, Scene_Splash) на это бросает «Steam failed to initialize.» — игра встаёт на заставке. Заглушку greenworks
// целиком не трогаем (initAPI:true увёл бы игры со своим greenworks на ветку Steam с облаком), правим сам объект, как только
// плагин его назначил: покупка и DLC «есть». Объект появляется глобальной переменной в конце файла плагина — ловим назначение.
(function () {
    var _og;
    try {
        Object.defineProperty(window, 'OrangeGreenworks', {
            configurable: true,
            get: function () { return _og; },
            set: function (v) {
                _og = v;
                if (v && typeof v === 'object') {
                    v.isSubscribedApp = function () { return true; };
                    v.isDLCInstalled = function () { return true; };
                }
            }
        });
    } catch (e) { /* уже определено — не мешаем */ }
})();

// ВОТ ЭТА СТРОЧКА СПАСЕТ ОТ КРАША process.argv[0]
window.process.argv = window.process.argv || ['/']; 

const mockPath = window.location.pathname || '/';
window.process.mainModule = { 
    filename: mockPath.endsWith('index.html') ? mockPath : mockPath + 'index.html' 
};
window.process.versions = window.process.versions || {};

// Бронежилет для process.env
let _env = { USER: 'Player' };
Object.defineProperty(window.process, 'env', {
    get: function() { return _env; },
    set: function(val) { _env = Object.assign(_env, val || {}); _env.USER = 'Player'; },
    configurable: true
});

// Подавляем ошибку Firefox/Chrome при выходе из полноэкранного режима
if (typeof document !== 'undefined') {
    const origExit = document.exitFullscreen;
    if (origExit) {
        document.exitFullscreen = function() {
            if (!document.fullscreenElement) return Promise.resolve();
            return origExit.call(this);
        };
    }
    const origMoz = document.mozCancelFullScreen;
    if (origMoz) {
        document.mozCancelFullScreen = function() {
            if (!document.mozFullScreenElement) return Promise.resolve();
            return origMoz.call(this);
        };
    }
    const origWebkit = document.webkitExitFullscreen;
    if (origWebkit) {
        document.webkitExitFullscreen = function() {
            if (!document.webkitFullscreenElement) return Promise.resolve();
            return origWebkit.call(this);
        };
    }
}

window.ExternalStorage = {
    _reply: function(cbId, res) {
        setTimeout(function() {
            if (window.AuraMZ && window.AuraMZ.Mobile && window.AuraMZ.Mobile.callbacks && window.AuraMZ.Mobile.callbacks[cbId]) {
                window.AuraMZ.Mobile.callbacks[cbId](res);
            }
        }, 10);
    },
    existsFile: function(id) { this._reply(id, "false"); return false; },
    saveFile: function(id) { this._reply(id, "true"); return false; },
    loadFile: function(id) { this._reply(id, ""); return false; },
    readFile: function(id) { this._reply(id, ""); return false; },
    removeFile: function(id) { this._reply(id, "true"); return false; },
    listFiles: function(id) { this._reply(id, "[]"); return false; },
    makeDir: function(id) { this._reply(id, "true"); return false; },
    selectExternalStorageDirectory: function(id) { this._reply(id, "null"); return false; },
    removeExternalStorageDirectory: function(id) { this._reply(id, "true"); return false; },
    writeFile: function(id) { this._reply(id, "true"); return false; }
};
window.Android = { showToast: function(){}, getVersion: function(){return "1.0";} };
// ============================================================================
// 0b. ADV_System stub — до загрузки TS_ADVsystem.js
// TS_ADVsystem.js строка 9: if(ADV_System == null) — без typeof!
// ============================================================================
if (typeof ADV_System === 'undefined') {
    window.ADV_System = null;
}



// ============================================================================
// 2. БЛОКИРОВЩИК ПЛАГИНОВ И ЛЕКАРЬ ПРОМИСОВ (Перехватчик)
// ============================================================================

// Плагины Seven Keys ждут от StorageManager.exists() промис и сразу зовут у
// ответа .then. Раньше для этого exists() и DataManager.savefileExists() всегда
// возвращали промис, а промис — всегда «истина»: ядро MV и плагины других игр считали,
// что есть любой сейв, и удалённые слоты висели в списке. Теперь ответ снова да/нет,
// а у да/нет есть .then — как у промиса с тем же значением. Обычный код это не задевает:
// промисы и await ищут .then только у объектов, а true и false — не объекты
if (!Boolean.prototype.then) {
    Object.defineProperty(Boolean.prototype, 'then', {
        value: function(onFulfilled, onRejected) { return Promise.resolve(this.valueOf()).then(onFulfilled, onRejected); },
        writable: true,
        configurable: true,
    });
}
if (!window.__rpgPluginHookInstalled) {
    window.__rpgPluginHookInstalled = true;
    
    var _origSrc = Object.getOwnPropertyDescriptor(HTMLScriptElement.prototype, 'src');
    if (_origSrc) {
        Object.defineProperty(HTMLScriptElement.prototype, 'src', {
            set: function(val) {
                if (val && typeof val === 'string') {
                    var lowerVal = val.toLowerCase();
                    // Список вредных и дев-плагинов, которые нужно заблокировать
                    var blockedPlugins = [
                        'auramz/mobile', 'toggle_save_dir', 'elimz_mobilecontrols', 
                        'cyclone-steam', 'drs_alldataextractor', 'ge_devonlymessageskipkey'
                    ];
                    
                    if (blockedPlugins.some(function(p) { return lowerVal.indexOf(p) > -1; })) {
                        console.log('[RPG Fixes] 🛑 Заблокирован конфликтный плагин: ' + val);
                        val = 'data:application/javascript,console.log("Blocked by RPG-Fixes!");';
                    }
                    
                    if (val.indexOf('js/plugins/') > -1) {
                        if (window.Scene_Boot && window.Scene_Boot.prototype && !window.__bootPromiseFixed) {
                            window.__bootPromiseFixed = true;
                            var _origBootLoad = window.Scene_Boot.prototype.loadPlayerData;
                            window.Scene_Boot.prototype.loadPlayerData = function() {
                                var res = _origBootLoad ? _origBootLoad.apply(this, arguments) : undefined;
                                return (res && typeof res.then === 'function') ? res : Promise.resolve(res);
                            };
                        }
                    }
                }
                
                if (_origSrc.set) {
                    return _origSrc.set.call(this, val);
                } else {
                    return this.setAttribute('src', val);
                }
            },
            get: function() { 
                if (_origSrc.get) {
                    return _origSrc.get.call(this); 
                } else {
                    return this.getAttribute('src');
                }
            }
        });
    }
}

// ============================================================================
// 3. ОСНОВНОЙ КОД RPG-FIXES (Ultimate v4.0 - Fullscreen Bulletproof)
// ============================================================================
(() => {
    if (window.__RPG_FIXES_ULTIMATE__) return;
    window.__RPG_FIXES_ULTIMATE__ = true;

    // Надписи меню и кнопок — на языке, выбранном в библиотеке. Библиотека хранит его
    // в localStorage (rpg_lang), а игры на сервере открываются с того же адреса, так что
    // выбор виден и здесь. При разработке игры живут на другом порту со своим localStorage —
    // туда язык приходит в адресе: ?lang=en
    const UI_TEXT = {
        ru: {
            settings: 'Настройки', home: 'В библиотеку', turbo: 'Турбо ×3 (T)', cheats: 'Чит-меню (C)', cheats_on: 'включено',
            restart: 'Перезапустить игру', restart_confirm: 'Нажмите ещё раз, чтобы перезапустить',
            loading: 'Загрузка игры…', loading_size: (n) => `Загрузка игры… ${n} МБ`, tl_wait: 'Перевожу…',
            stretch: 'Растянуть экран', smooth: 'Сглаживание', fullscreen: 'На весь экран',
            touch: 'Касания по игре',
            fps: 'Счётчик кадров', spikes: 'Журнал подтормаживаний',
            // Меню ⚙: короткие подписи плиток и нижнего ряда (полное имя остаётся читалке экрана), заголовки разделов, «Ещё»
            shot_short: 'Момент', rewind_short: 'Перемотка', clean_short: 'Без текста', restart_short: 'Перезапустить', menu_game: 'Игра', menu_screen: 'Экран', menu_more: 'Ещё',
            stick: 'Джойстик', prev: 'Предыдущий (Q)', next: 'Следующий (W)',
            skip: 'Пропуск', skip_hint: 'Пропуск текста (Ctrl)', dash: 'Бег', dash_hint: 'Бег (Shift)',
            back: 'назад', menu: 'меню', back_hint: 'Назад, меню (X)', ok: 'ок', ok_hint: 'Выбрать (Z)', a_hint: 'Клавиша A',
            keys: 'Другие клавиши', keys_abc: 'Вся клавиатура',
            cap_auto: 'авто', cap_skip: 'пропуск', cap_log: 'журнал', cap_hide: 'скрыть',
            sync_busy: 'Синхронизация…', sync_ok: 'Сохранено',
            sync_offline: 'Ждём сеть, сохранено локально',
            sync_lost: 'Нет связи с сервером, а в браузере нет места: не закрывайте игру, пока не вернётся сеть',
            sync_error: 'Ошибка сервера',
            sync_conflict: 'На сервере этот слот новее, ваш сейв сохранён в истории сейвов',
            fps_frame: 'кадр', fps_spikes: 'рывки', fps_line: (n, k) => `${n} к/с, рывков ${k}`,
            spikes_total: 'всего', spikes_clear: 'Очистить', spikes_cleared: 'Журнал очищен', spikes_ms: 'мс', spikes_parallel: 'параллельных событий', spikes_tex: 'текстур',
            close: 'Закрыть', hide: 'Скрыть (H)', hide_back: 'Вернуть: H или касание', hide_back_touch: 'Коснитесь, чтобы вернуть', together: 'Играть вместе',
            emote: 'Эмоция', emote_names: ['Восклицание', 'Вопрос', 'Музыка', 'Сердце', 'Злость', 'Пот', 'Досада', 'Молчание', 'Идея', 'Сон'],
            // «Рядом» (api/public/ghosts.js): панель из четырёх вкладок. Коды фраз и статусов — только в конец, по номеру они ходят по сети
            nearby: 'Рядом', nearby_tabs: ['Шары', 'Фразы', 'Люди', 'Передать'],
            phrases: ['Иди сюда', 'Подожди', 'Пойдём', 'Спасибо', 'Да', 'Нет', 'Отойду', 'Я снова тут', 'Пока', 'Смотри'],
            // Записки на карте (ghosts.js): номера шаблонов и слов ходят по сети и лежат в базе — только дописывать в конец, не переставлять.
            // {w} — только у первых пяти шаблонов (NEEDS_WORD в services/mapNotes.js)
            note_tab: 'Записка',
            note_tpl: ['Впереди: {w}', 'Осторожно: {w}', 'Рядом: {w}', 'Попробуй: {w}', 'Нужно: {w}', 'Сохранись здесь', 'Сюда не ходи', 'Поговори ещё раз', 'Тупик', 'Вернись позже', 'Тут секрет'],
            note_words: ['сундук', 'дверь', 'ключ', 'босс', 'ловушка', 'сильный враг', 'торговец', 'лечение', 'проход', 'выход', 'лестница', 'предмет', 'деньги', 'рычаг', 'стена', 'бой', 'сцена', 'концовка', 'выбор', 'тайник'],
            note_what: 'Что', note_word: 'Слово', note_leave: 'Оставить здесь', note_named: 'Подписать именем', note_named_sub: 'Без имени другие увидят «кто-то»',
            note_someone: 'кто-то', note_yours: 'Ваша записка', note_helped: (n) => `помогло: ${n}`, note_help: 'Помогло', note_marked: 'Отмечено', note_remove: 'Убрать',
            note_left: 'Записка оставлена', note_removed: 'Записка убрана', note_walk_only: 'Оставить можно, когда герой свободно ходит по карте',
            note_no_map: 'На этой карте записки не работают', note_full_map: 'На этой карте уже 3 ваши записки', note_full_game: 'В этой игре у вас уже 40 записок',
            note_slow: 'На сегодня хватит: 15 записок в день', note_err: 'Не получилось: нет связи', note_hidden: 'Записки — когда вас видно в этой игре',
            st_names: ['', '', 'в бою', 'в сцене', 'в меню', 'нет на месте'],
            nearby_here: (n) => (n <= 1 ? 'рядом с вами' : `рядом, ${T.goal_steps(n)}`), nearby_map: 'на другой карте', nearby_title: 'в меню или на титуле',
            nearby_empty: 'Сейчас в этой игре никого', nearby_busy: 'Подождите конца сцены', nearby_give_far: 'Передать можно тому, кто в 3 шагах',
            nearby_too: (names, n) => `${names} тоже в этой игре`, nearby_block: 'Заблокировать', nearby_cancel: 'Отмена',
            nearby_block_ask: (name) => `Вы и ${name} перестанете видеть друг друга; снять блок — в Настройках, «Для других»`,
            trade: 'Передать предмет', trade_to: 'Кому передать', trade_what: (name) => `Что передать: ${name}`, trade_none: 'Нечего передавать',
            trade_items: 'Предметы', trade_weapons: 'Оружие', trade_armors: 'Броня', trade_offer: 'Предложить', trade_less: 'Меньше', trade_more: 'Больше',
            trade_wait: (name) => `Ждём ответа: ${name}`, trade_withdraw: 'Отозвать',
            trade_ask: (name, what) => `${name} предлагает: ${what}`, trade_take: 'Взять', trade_no: 'Не нужно',
            trade_done_out: (name, what) => `Передано, ${name}: ${what}`, trade_done_in: (name, what) => `Получено, ${name}: ${what}`,
            trade_declined: (name) => `${name}: спасибо, не нужно`, trade_expired_out: 'Время вышло, предмет у вас', trade_expired_in: 'Время вышло',
            trade_lacks: 'Этого предмета у вас уже нет', trade_full_out: (name) => `${name}: в сумке нет места`, trade_full_in: 'В сумке не помещается',
            trade_gone: (name) => `${name}: уже не рядом`, trade_failed: 'Передача не удалась.', trade_back: 'Предмет вернулся.', trade_cancelled: 'Передача отменена',
            trade_far: 'Человек слишком далеко', trade_busy: 'Сейчас нельзя, подождите', trade_slow: 'Слишком часто, подождите минуту', trade_err: 'Не получилось',
            mark_saved: 'Момент сохранён',
            ending_found: (n, total) => (total >= n ? `Концовка найдена — ${n}-я из ${total}` : 'Концовка найдена'),
            mark_blocked: 'Запомнить можно на карте, не в бою и не в меню', mark_failed: 'Не запомнилось: нет связи с сервером',
            mark_full: 'Моментов слишком много: уберите лишние в окне игры',
            marks_loading: 'Загружаю…', mark_load_failed: 'Момент не загрузился',
            slot_load_failed: 'Сейв не загрузился',
            shot: 'Запомнить момент (P)', shot_failed: 'Момент не запомнился',
            // Плашка после P (shotToast): коротко, что случилось и что можно сделать; подсказка — только первые два раза
            moment_saved: 'Момент сохранён', shot_frame: 'Кадр сохранён в картинки', frame_battle: 'Начало боя — в «Моих»',
            frame_battle_none: 'В бою игру сохранить нельзя', frame_menu: 'В меню игру сохранить нельзя',
            moment_sign: 'Подписать', moment_undo: 'Отменить', moment_sign_title: 'Подпись к моменту', moment_sign_ph: 'Например, перед покупкой меча',
            moment_sign_ok: 'Готово', moment_sign_cancel: 'Отмена', moment_undone: 'Момент убран', moment_signed: 'Подписано',
            moment_full: 'Момент не сохранён', moment_full_sub: (n) => `Мест нет: ${n} из ${n}`, moment_full_hint: 'Уберите лишние в окне игры, вкладка «Моменты»', frame_undone: 'Кадр убран', frame_undone_battle: 'Кадр убран. Начало боя осталось в «Моих моментах»',
            moment_undo_failed: 'Не убралось: нет связи с сервером', moment_sign_failed: 'Подпись не сохранилась', shots_full: 'Кадров слишком много: уберите лишние в окне игры',
            moment_tip: 'Все моменты — в окне игры, вкладка «Моменты». Перемотка — Backspace', moment_tip_touch: 'Все моменты — в окне игры. Перемотка — кнопка на пульте',
            pad_moment: 'момент', pad_rewind: 'перемотка', pad_hide: 'скрыть', day_today: 'Сегодня', day_yesterday: 'Вчера',
            keys_title: 'В любой игре библиотеки', keys_moment: 'P — запомнить момент', keys_rewind: 'Backspace — перемотка назад: игра сама ставит точки перед сценами, выборами и боями', keys_touch: 'Касание — дальше по тексту. Остальное — на пульте и под шестерёнкой', keys_touch_hide: 'Двумя пальцами — скрыть игру', keys_cheats: 'C — чит-меню',
            keys_skip: 'Ctrl (держать) — пропуск текста', keys_auto: 'A — авто-текст: страницы листаются сами и ждут, пока договорит голос',
            keys_clean: 'V — картинка без окна текста; любая клавиша — вернуть', keys_turbo: 'T — турбо ×3 на карте и в бою', keys_mute: 'M — без звука',
            keys_hide: 'H — скрыть игру', keys_help: 'Клавиши', keys_pad: 'Геймпад: RT (держать) — пропуск, LT — перемотка, Back — момент, Start — меню игры',
            // Жесты и мышь, пока реплика ждёт «дальше» (setupTapToRead, setupMouseReading)
            keys_touch_hold: 'Подержать палец — текст бежит, пока держите', keys_touch_up: 'Провести вверх — картинка без текста',
            keys_touch_edge: 'Провести влево — прошлые реплики', keys_wheel: 'Колесо вверх — прошлые реплики',
            keys_rmb: 'Правая кнопка (держать) — картинка без текста',
            answer_again: 'Коснитесь ещё раз, чтобы ответить',
            gestures_hint: 'Подержите палец — текст бежит. Проведите вверх — картинка без текста, влево — прошлые реплики',
            awake_off: 'Экран может гаснуть', awake_why: 'Этот браузер не даёт игре держать экран включённым. Поставьте автоблокировку подольше в настройках телефона или откройте библиотеку по адресу https://',
            auto: 'Авто-текст (A)', auto_on: 'Авто-текст включён: страницы листаются сами', auto_off: 'Авто-текст выключен',
            instant: 'Текст сразу', instant_on: 'Текст сразу включён: страница выходит целиком', instant_off: 'Текст сразу выключен',
            pace: 'Темп авто-текста', paces: ['Очень медленно', 'Медленно', 'Обычно', 'Быстро', 'Очень быстро'],
            gallery_menu: 'Галерея', skip_read: 'Пропускать прочитанное',
            hints: 'Подсказки', hints_back: 'Подсказки', hints_author: 'От автора', hints_other: 'Другие файлы', hints_guides: 'Прохождения', hints_note: 'Моя заметка',
            hints_empty: 'В папке игры нет памяток автора, прохождения не найдены. Свою заметку можно записать ниже.', hints_note_ph: 'Что не забыть: код, место, кого искать',
            hints_saved: 'Заметка сохранена', hints_save_failed: 'Заметка не сохранилась', hints_failed: 'Подсказки не загрузились', hints_doc_failed: 'Файл не открылся',
            // Перевод памяток автора (setupHints, docTlBox)
            dtl_go: (usd) => `Перевести заметки автора${usd == null ? '' : ` — ${usd < 0.001 ? 'меньше 0,1 ¢' : `около ${(usd * 100).toLocaleString('ru', { maximumFractionDigits: usd < 0.1 ? 1 : 0 })} ¢`}`}`,
            dtl_hint: 'Нейросеть переведёт памятки автора один раз: перевод увидят все, кто открывает игру', dtl_running: (done, total) => `Перевожу: ${done} из ${total}`,
            dtl_why: { key: 'Нейросеть не приняла ключ', quota: 'На счёте нейросети кончились деньги', busy: 'Нейросеть не ответила — попробуйте позже', 'no-engine': 'Ключ нейросети не задан', 'owner-only': 'Только для администратора' },
            dtl_tl: 'Перевод', dtl_orig: 'Оригинал', dtl_note: (n, cut) => [n ? `Не переведено строк: ${n}` : '', cut ? 'Переведено начало файла' : ''].filter(Boolean).join('. ') || 'Перевод нейросети',
            hints_ingame: 'В самой игре', badges_label: 'Значки у вариантов выбора', badges: { off: 'Выкл', danger: 'Опасные', all: 'Все' },
            // «Спросить игру» (setupHints, askBlock)
            ask_title: 'Спросить игру', ask_ph: 'Где ключ от подвала? Куда идти дальше?', ask_search_ph: 'Слова из игры: ключ, подвал, имя', ask_send: 'Спросить',
            ask_next: 'Что делать дальше?', ask_spoil: 'Ответы со спойлерами', ask_busy: 'Ищу в тексте игры…', ask_building: 'Собираю текст игры — спросите через минуту',
            ask_failed: 'Не получилось спросить — попробуйте ещё раз', ask_none: 'В том, что вы видели, этого нет', ask_none_all: 'В тексте игры об этом ничего нет',
            ask_noplace: 'Не нашёл эту карту в данных игры', ask_search: 'Что нашлось в тексте игры', ask_more_go: 'Показать со спойлерами',
            ask_more: (g, s) => `Слова вопроса есть ещё ${[g ? `дальше по игре (${g})` : '', s ? `в прохождении (${s})` : ''].filter(Boolean).join(' и ')}`,
            ask_why: { 'no-engine': 'Ключ нейросети не задан — только поиск по тексту игры', 'ask-off': 'Ответы словами владелец не включил — поиск по тексту игры',
                'ask-cap': 'Ответы на сегодня кончились — поиск по тексту игры', 'ask-limit': 'Сегодня вы спросили 40 раз — дальше поиск по тексту игры' },
            ask_price: (usd) => (usd < 0.001 ? 'Вопрос — меньше 0,1 ¢' : `Вопрос — около ${(usd * 100).toLocaleString('ru', { maximumFractionDigits: 1 })} ¢`),
            ask_next_price: (usd) => `Что делать дальше — ${usd < 0.001 ? 'меньше 0,1 ¢' : `около ${(usd * 100).toLocaleString('ru', { maximumFractionDigits: 1 })} ¢`}`,
            ask_people: (c) => `Платит владелец, на сегодня осталось ${c >= 1 ? `около ${Math.round(c)} ¢` : 'меньше 1 ¢'}`,
            ask_exits: 'Отсюда можно пройти', ask_new: 'ещё не были', ask_todo: 'Здесь ещё не говорили', ask_someone: 'Событие без имени',
            ask_scenes: (n) => `Сцен здесь, которых вы не видели: ${n}`, ask_nothing: 'Здесь, похоже, всё сделано — спросите словами, что ищете',
            sheet_more: 'Развернуть', sheet_less: 'Свернуть',
            goal_show: 'Показать путь', goal_show_name: (n) => `Показать путь: ${n}`, goal_take: 'Отведи меня', goal_stop: 'Стоп', goal_again: 'Ещё раз', goal_clear: 'Убрать метку', goal_target: 'Цель',
            goal_steps: (n) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? 'шаг' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 'шага' : 'шагов'}`,
            goal_away: (n) => `${T.goal_steps(n)} отсюда`, goal_walk: 'Иду к цели', goal_walk_key: 'Нажмите любую клавишу, чтобы остановиться', goal_walk_touch: 'Коснитесь экрана, чтобы остановиться',
            goal_here: 'На месте', goal_here_sub: (n) => (n ? `${n} перед вами. Дальше сами` : 'Цель перед вами. Дальше сами'), goal_stuck: 'Путь перегорожен', goal_stuck_sub: 'Кто-то или что-то встало на дороге. Метка осталась — ищите обход сами',
            goal_event: 'На пути событие — дальше сами', goal_event_sub: 'На дороге дверь или ловушка, а ходьба на такие места не наступает. Дойдите до неё сами — метка останется',
            goal_far: 'Пешком не дойти', goal_far_sub: 'От вас до цели на этой карте нет прохода — возможно, он откроется позже. Метка осталась',
            goal_where: 'Куда идти', goal_list: 'Список', where_title: 'Куда идти', where_sub: 'места, куда можно пройти, — бесплатно',
            where_nothing: 'На этой карте показывать нечего: выходов и людей, с кем не договорили, нет. Если вы здесь недавно, включите «Ответы со спойлерами» в «Подсказках»',
            where_notmap: 'Список строится по карте, а сейчас не карта: бой, меню или разговор. Закройте и попробуйте снова',
            where_nobtn: 'Показать на экране можно только то, что есть на этой карте. Здесь из списка нет ничего: возможно, этой карты ещё нет в «Пути». Включите «Ответы со спойлерами» в «Подсказках»',
            ask_src: {
                event: (x) => (x.place && x.event ? `${x.place}, событие «${x.event}»` : x.place || `Событие «${x.event}»`), ce: (x) => (x.event ? `Событие «${x.event}»${x.place ? `, ${x.place}` : ''}` : x.place || 'Событие игры'),
                item: (x) => `Предмет «${x.event}»`, map: (x) => x.place, ending: (x) => `Концовка «${x.event}»`, scene: (x) => `Сцена «${x.title}»`,
                guide: (x) => `Прохождение ${x.site || ''}`, person: (x) => x.event, endings: () => 'Концовки игры', exits: () => 'Куда можно пройти',
                todo: () => 'Что здесь ещё не сделано', path: () => 'Ваш «Путь»', unlock: () => 'Сцена здесь, которую вы не видели',
                near: () => 'Рядом с вами', party: () => 'Ваш отряд', lines: () => 'Последние реплики', recap: () => '«Ранее в игре»',
                ahead: (x) => (x.title ? `Сцена «${x.title}»` : `Ещё не видели: ${x.place || ''}${x.event ? `, событие «${x.event}»` : ''}`),
            },
            badges_hint: {
                off: 'Варианты ответа — как в игре, без значков',
                danger: 'Значок у варианта, после которого сразу конец игры, возврат к титулу или бой',
                all: 'Ещё сцена, другая карта и ответ, который вы уже выбирали. Немного раскрывает сюжет',
            },
            near_label: 'Сцена рядом', near_hint: 'Тихая строка вверху на карте, где есть сцена, которую вы ещё не видели. Название сцены не показывается',
            scene_near: 'Здесь есть сцена, которую вы ещё не видели',
            ease: 'Облегчить этот бой', ease_sub: 'Второе поражение. Облегчить? Здоровье и атака врагов — вдвое меньше',
            ease_moment: 'До облегчения', ease_done: 'Бой облегчён до победы. Вернуться к честному бою — момент «До облегчения» в перемотке',
            ease_no_moment: 'Бой облегчён до победы, но момент «До облегчения» не запомнился', ease_failed: 'Не получилось облегчить бой: чит-меню не загрузилось',
            clean: 'Картинка без текста (V)', clean_back: 'Любая клавиша или касание — вернуть текст', clean_back_touch: 'Коснитесь — текст вернётся',
            mute: 'Без звука (M)', mute_on: 'Звук выключен', mute_off: 'Звук включён', turbo_on: 'Турбо ×3 — на карте и в бою', turbo_off: 'Турбо выключено',
            rewind: 'Перемотка (⌫)', rewind_title: 'Перемотка', rewind_hint: 'Игра сама ставит точки: перед сценой, перед выбором, перед боем, на новой карте и раз в 10 минут',
            rewind_over: 'Перемотать назад?', rewind_over_hint: 'Игра окончена: вернитесь к точке до поражения', rewind_keys: [['← →', 'выбрать'], ['Enter', 'играть отсюда'], ['S', 'оставить', 'keep'], ['Esc', 'закрыть']],
            rewind_go: 'Играть отсюда', rewind_answer: (a) => `в прошлый раз: «${a}»`, choice_n: (n) => `вариант ${n}`, rewind_keep: 'Оставить', rewind_kept: 'Оставлено', rewind_kept_note: 'Теперь это ваш момент, новые точки его не заменят', rewind_now: 'сейчас',
            rewind_empty: 'Точек пока нет. Игра ставит их сама — перед сценой, перед выбором, перед боем, на новой карте и раз в 10 минут игры',
            rewind_failed: 'Точки не загрузились', rewind_again: 'Повторить', rewind_back_note: 'Вернулись. Передумали — в перемотке есть «До перемотки»',
            why_scene: 'Перед сценой', why_scene_short: 'сцена',
            rewind_group: { lines: 'Реплики', run: 'Это прохождение', own: 'Мои', other: 'Другие прохождения' }, rewind_group_short: { other: 'Другие' },
            why_cheat: 'Перед читом', why_cheat_short: 'чит',
            why_battle: 'Перед боем', why_choice: 'Перед выбором', why_map: 'Новая карта',
            why_battle_short: 'бой', why_choice_short: 'выбор', why_map_short: 'карта', why_timer_short: '10 мин',
            why_back: 'До перемотки', why_back_short: 'до перемотки', why_exit: 'Где вышли', why_exit_short: 'выход',
            why_pin: 'Перед необратимым', why_pin_short: 'необратимое', rewind_pinned: 'Защищена', pin_saved: 'Сохранено перед необратимым выбором, это место не сотрётся',
            rewind_gone: 'Этой точки уже нет — её сменили новые. Выберите другую',
            choice_cancel: 'отказ',
            ago_now: 'только что', ago_min: (n) => `${n} мин назад`, ago_h: (n) => `${n} ч назад`,
            // Кодовые замки (setupCodeHelp) и «Кто есть кто» прямо в игре (setupWhois)
            code_help: 'Помощь с кодом', code_seen: 'Где были эти цифры', code_looking: 'Ищу в увиденных сценах…', code_none: 'В увиденном тексте этих цифр не нашлось',
            code_reveal: 'Показать ответ', code_warn: 'Это решение загадки. Покажем число, с которым игра сравнит ввод, — набрать его всё равно нужно самим.',
            code_yes: 'Показать', code_no: 'Не надо', code_answer: 'Игра ждёт число',
            code_days: (n) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? 'день' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'дня' : 'дней'} назад`,
            whois: 'Кто есть кто', whois_scenes: (n) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? 'сцена' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'сцены' : 'сцен'}`,
            whois_found: (n) => `найдено ${n}`, whois_from_game: 'Из игры', whois_start: 'С начала', whois_unmet: (n) => `Ещё не встретили: ${n}`,
            whois_empty: 'Пока никого: люди появятся здесь, когда вы их встретите', whois_loading: 'Загружаю…',
            whois_all_title: 'Все люди игры', whois_met_title: 'Кого встретили', whois_all_link: 'Все люди', whois_grp: { main: 'Главные', scenes: 'Со сценами', minor: 'Эпизодические' },
            whois_roles: (n) => `Без имени: ${n}`, whois_more: (n) => `и ещё ${n}`, whois_here: 'Кто здесь', whois_speaking: 'говорит', whois_new: { f: 'новая', m: 'новый', x: 'новый' },
            whois_ready: { f: 'Сцену с ней можно открыть сейчас', m: 'Сцену с ним можно открыть сейчас', x: 'Сцену можно открыть сейчас' },
            whois_tap_set: 'Нажатие на имя или лицо открывает карточку', whois_tap_hint: 'Нажмите на имя — кто это', whois_ingame_sub: 'значки у выбора, сцена рядом, нажатие на имя',
            whois_nums: { f: 'Её числа', m: 'Его числа', x: 'Числа' }, whois_next_h: { f: 'Что дальше с ней', m: 'Что дальше с ним', x: 'Что дальше' },
            whois_next: (need) => `Ближайшая сцена: ${need}`, whois_next_at: (place, need) => `Ближайшая сцена — ${place}: ${need}`, whois_next_free: 'достаточно дойти до события',
            whois_need: { var: (n) => `${n.name} ${n.eq ? 'ровно' : 'от'} ${n.want}`, sw: (n) => `«${n.name}» ${n.want === false ? 'выключено' : 'включено'}`, item: (n) => `предмет «${n.name}»`,
                self: () => 'событие уже было раньше', other: (n) => `«${n.name}»` },
            whois_now: (v) => `у вас ${v}`, whois_here_map: { f: 'Она здесь, на этой карте', m: 'Он здесь, на этой карте', x: 'Здесь, на этой карте' },
            whois_scenes_btn: { f: 'Её сцены', m: 'Его сцены', x: 'Сцены' }, whois_no_found: { f: 'Сцен с ней пока не нашли', m: 'Сцен с ним пока не нашли', x: 'Сцен пока не нашли' },
        },
        en: {
            settings: 'Settings', home: 'Back to library', turbo: 'Turbo ×3 (T)', cheats: 'Cheat menu (C)', cheats_on: 'on',
            restart: 'Restart game', restart_confirm: 'Press again to restart',
            loading: 'Loading game…', loading_size: (n) => `Loading game… ${n} MB`, tl_wait: 'Translating…',
            stretch: 'Stretch to screen', smooth: 'Smoothing', fullscreen: 'Full screen',
            touch: 'Touch input in game',
            fps: 'FPS counter', spikes: 'Stutter log',
            shot_short: 'Moment', rewind_short: 'Rewind', clean_short: 'No text', restart_short: 'Restart', menu_game: 'Game', menu_screen: 'Screen', menu_more: 'More',
            stick: 'Joystick', prev: 'Previous (Q)', next: 'Next (W)',
            skip: 'Skip', skip_hint: 'Skip text (Ctrl)', dash: 'Run', dash_hint: 'Run (Shift)',
            back: 'back', menu: 'menu', back_hint: 'Back, menu (X)', ok: 'ok', ok_hint: 'Confirm (Z)', a_hint: 'Key A',
            keys: 'More keys', keys_abc: 'Full keyboard',
            cap_auto: 'auto', cap_skip: 'skip', cap_log: 'log', cap_hide: 'hide',
            sync_busy: 'Syncing…', sync_ok: 'Saved',
            sync_offline: 'Waiting for network, saved locally',
            sync_lost: 'No connection to the server and no space left in the browser: keep the game open until the network is back',
            sync_error: 'Server error',
            sync_conflict: 'The server has a newer save in this slot, yours is kept in the save history',
            fps_frame: 'frame', fps_spikes: 'spikes', fps_line: (n, k) => `${n} fps, spikes ${k}`,
            spikes_total: 'total', spikes_clear: 'Clear', spikes_cleared: 'Log cleared', spikes_ms: 'ms', spikes_parallel: 'parallel events', spikes_tex: 'textures',
            close: 'Close', hide: 'Hide (H)', hide_back: 'Bring it back: H or a tap', hide_back_touch: 'Tap to return', together: 'Play together',
            emote: 'Emote', emote_names: ['Exclamation', 'Question', 'Music', 'Heart', 'Anger', 'Sweat', 'Frustration', 'Silence', 'Idea', 'Sleep'],
            // «Nearby» (api/public/ghosts.js): a panel of four tabs. Phrase and status codes are append-only: they travel the network as numbers
            nearby: 'Nearby', nearby_tabs: ['Balloons', 'Phrases', 'People', 'Give'],
            phrases: ['Come here', 'Wait', 'Let’s go', 'Thanks', 'Yes', 'No', 'Be right back', 'I’m back', 'Bye', 'Look'],
            // Записки на карте (ghosts.js): номера шаблонов и слов ходят по сети и лежат в базе — только дописывать в конец, не переставлять.
            // {w} — только у первых пяти шаблонов (NEEDS_WORD в services/mapNotes.js)
            note_tab: 'Note',
            note_tpl: ['Ahead: {w}', 'Careful: {w}', 'Nearby: {w}', 'Try: {w}', 'Needed: {w}', 'Save here', 'Don’t go here', 'Talk again', 'Dead end', 'Come back later', 'Secret here'],
            note_words: ['chest', 'door', 'key', 'boss', 'trap', 'strong enemy', 'merchant', 'healing', 'passage', 'exit', 'stairs', 'item', 'money', 'lever', 'wall', 'fight', 'scene', 'ending', 'choice', 'hidden stash'],
            note_what: 'What', note_word: 'Word', note_leave: 'Leave here', note_named: 'Sign with my name', note_named_sub: 'Without a name others see “someone”',
            note_someone: 'someone', note_yours: 'Your note', note_helped: (n) => `helped: ${n}`, note_help: 'Helpful', note_marked: 'Marked', note_remove: 'Remove',
            note_left: 'Note left', note_removed: 'Note removed', note_walk_only: 'You can leave one while walking freely on the map',
            note_no_map: 'Notes don’t work on this map', note_full_map: 'You already have 3 notes on this map', note_full_game: 'You already have 40 notes in this game',
            note_slow: 'That’s enough for today: 15 notes a day', note_err: 'Didn’t work: no connection', note_hidden: 'Notes work while you are visible in this game',
            st_names: ['', '', 'in battle', 'in a scene', 'in a menu', 'away'],
            nearby_here: (n) => (n <= 1 ? 'next to you' : `nearby, ${T.goal_steps(n)}`), nearby_map: 'on another map', nearby_title: 'in a menu or on the title',
            nearby_empty: 'Nobody else in this game', nearby_busy: 'Wait for the scene to end', nearby_give_far: 'You can give to someone within 3 steps',
            nearby_too: (names, n) => `${names} ${n > 1 ? 'are' : 'is'} in this game too`, nearby_block: 'Block', nearby_cancel: 'Cancel',
            nearby_block_ask: (name) => `You and ${name} will stop seeing each other; undo it in Settings, “For others”`,
            trade: 'Give an item', trade_to: 'Give to', trade_what: (name) => `Give to ${name}`, trade_none: 'Nothing to give',
            trade_items: 'Items', trade_weapons: 'Weapons', trade_armors: 'Armor', trade_offer: 'Offer', trade_less: 'Less', trade_more: 'More',
            trade_wait: (name) => `Waiting for ${name}`, trade_withdraw: 'Withdraw',
            trade_ask: (name, what) => `${name} offers: ${what}`, trade_take: 'Take', trade_no: 'No thanks',
            trade_done_out: (name, what) => `Given to ${name}: ${what}`, trade_done_in: (name, what) => `Received from ${name}: ${what}`,
            trade_declined: (name) => `${name} declined`, trade_expired_out: 'Time ran out, you keep the item', trade_expired_in: 'Time ran out',
            trade_lacks: 'You no longer have this item', trade_full_out: (name) => `${name} has no room`, trade_full_in: 'No room in your bag',
            trade_gone: (name) => `${name} left`, trade_failed: 'The trade failed.', trade_back: 'The item is back with you.', trade_cancelled: 'Trade cancelled',
            trade_far: 'Too far away', trade_busy: 'Not now, please wait', trade_slow: 'Too often, wait a minute', trade_err: 'Could not send',
            mark_saved: 'Moment saved',
            ending_found: (n, total) => (total >= n ? `Ending found — ${n} of ${total}` : 'Ending found'),
            mark_blocked: 'Moments work on the map, not in battle or menus', mark_failed: 'Not saved: no connection to the server',
            mark_full: 'Too many moments: remove some in the game window',
            marks_loading: 'Loading…', mark_load_failed: 'The moment did not load',
            slot_load_failed: 'The save did not load',
            shot: 'Remember this moment (P)', shot_failed: 'The moment was not saved',
            moment_saved: 'Moment saved', shot_frame: 'Frame saved to pictures', frame_battle: 'Battle start is in “Mine”',
            frame_battle_none: 'The game cannot save in battle', frame_menu: 'The game cannot save in a menu',
            moment_sign: 'Add a label', moment_undo: 'Undo', moment_sign_title: 'Label for the moment', moment_sign_ph: 'For example, before buying the sword',
            moment_sign_ok: 'Done', moment_sign_cancel: 'Cancel', moment_undone: 'Moment removed', moment_signed: 'Label added',
            moment_full: 'Moment not saved', moment_full_sub: (n) => `No room: ${n} of ${n}`, moment_full_hint: 'Remove extras in the game window, “Moments” tab', frame_undone: 'Frame removed', frame_undone_battle: 'Frame removed. The start of the battle stays in “My moments”',
            moment_undo_failed: 'Not removed: no connection to the server', moment_sign_failed: 'Label not saved', shots_full: 'Too many frames: remove some in the game window',
            moment_tip: 'All moments are in the game window, Moments tab. Rewind — Backspace', moment_tip_touch: 'All moments are in the game window. Rewind — the button on the pad',
            pad_moment: 'moment', pad_rewind: 'rewind', pad_hide: 'hide', day_today: 'Today', day_yesterday: 'Yesterday',
            keys_title: 'In every game of the library', keys_moment: 'P — remember this moment', keys_rewind: 'Backspace — rewind: the game sets points before scenes, choices and battles by itself', keys_touch: 'Tap — next line. The rest is on the pad and under the gear', keys_touch_hide: 'Two fingers — hide the game', keys_cheats: 'C — cheat menu',
            keys_skip: 'Ctrl (hold) — skip text', keys_auto: 'A — auto text: pages turn by themselves and wait for the voice to finish',
            keys_clean: 'V — the picture without the text box; any key brings it back', keys_turbo: 'T — turbo ×3 on the map and in battle', keys_mute: 'M — mute',
            keys_hide: 'H — hide the game', keys_help: 'Keys', keys_pad: 'Gamepad: RT (hold) — skip, LT — rewind, Back — moment, Start — game menu',
            keys_touch_hold: 'Hold a finger — the text runs while you hold', keys_touch_up: 'Swipe up — the picture without text',
            keys_touch_edge: 'Swipe left — earlier lines', keys_wheel: 'Wheel up — earlier lines',
            keys_rmb: 'Right button (hold) — the picture without text',
            answer_again: 'Tap again to answer',
            gestures_hint: 'Hold a finger to run the text. Swipe up for the picture without text, left for earlier lines',
            awake_off: 'The screen may turn off', awake_why: 'This browser does not let the game keep the screen on. Set a longer auto-lock in the phone settings or open the library at an https:// address',
            auto: 'Auto text (A)', auto_on: 'Auto text on: pages turn by themselves', auto_off: 'Auto text off',
            instant: 'Instant text', instant_on: 'Instant text on: a page appears all at once', instant_off: 'Instant text off',
            pace: 'Auto text speed', paces: ['Very slow', 'Slow', 'Normal', 'Fast', 'Very fast'],
            gallery_menu: 'Gallery', skip_read: 'Skip read text only',
            hints: 'Hints', hints_back: 'Hints', hints_author: 'From the author', hints_other: 'Other files', hints_guides: 'Walkthroughs', hints_note: 'My note',
            hints_empty: 'The game folder has no notes from the author and no walkthroughs were found. You can write your own note below.', hints_note_ph: 'What not to forget: a code, a place, who to look for',
            hints_saved: 'Note saved', hints_save_failed: 'Note was not saved', hints_failed: 'Hints did not load', hints_doc_failed: 'The file did not open',
            // Перевод памяток автора (setupHints, docTlBox)
            dtl_go: (usd) => `Translate the notes of the author${usd == null ? '' : ` — ${usd < 0.001 ? 'under 0.1¢' : `about ${(usd * 100).toLocaleString('en', { maximumFractionDigits: usd < 0.1 ? 1 : 0 })} ¢`}`}`,
            dtl_hint: 'The language model translates the notes of the author once: everyone who opens the game sees the translation', dtl_running: (done, total) => `Translating: ${done} of ${total}`,
            dtl_why: { key: 'The language model refused the key', quota: 'The language model account is out of money', busy: 'The language model did not answer — try later', 'no-engine': 'No language model key', 'owner-only': 'Administrator only' },
            dtl_tl: 'Translation', dtl_orig: 'Original', dtl_note: (n, cut) => [n ? `Lines not translated: ${n}` : '', cut ? 'Only the start of the file is translated' : ''].filter(Boolean).join('. ') || 'Translated by a language model',
            hints_ingame: 'In the game itself', badges_label: 'Icons on answer choices', badges: { off: 'Off', danger: 'Risky', all: 'All' },
            // "Ask the game" (setupHints, askBlock)
            ask_title: 'Ask the game', ask_ph: 'Where is the cellar key? Where do I go next?', ask_search_ph: 'Words from the game: key, cellar, a name', ask_send: 'Ask',
            ask_next: 'What to do next?', ask_spoil: 'Answers with spoilers', ask_busy: 'Searching the game text…', ask_building: 'Collecting the game text — ask again in a minute',
            ask_failed: 'Could not ask — try again', ask_none: 'Nothing about this in what you have seen', ask_none_all: 'Nothing about this in the game text',
            ask_noplace: 'This map is not in the game data', ask_search: 'Found in the game text', ask_more_go: 'Show with spoilers',
            ask_more: (g, s) => `The question's words also appear ${[g ? `later in the game (${g})` : '', s ? `in the walkthrough (${s})` : ''].filter(Boolean).join(' and ')}`,
            ask_why: { 'no-engine': 'No language model key — only search in the game text', 'ask-off': 'The owner has not turned on answers — search in the game text',
                'ask-cap': 'Answers are used up for today — search in the game text', 'ask-limit': 'You asked 40 times today — search in the game text from here' },
            ask_price: (usd) => (usd < 0.001 ? 'A question costs under 0.1¢' : `A question costs about ${(usd * 100).toLocaleString('en', { maximumFractionDigits: 1 })}¢`),
            ask_next_price: (usd) => `What to do next — ${usd < 0.001 ? 'under 0.1¢' : `about ${(usd * 100).toLocaleString('en', { maximumFractionDigits: 1 })}¢`}`,
            ask_people: (c) => `The owner pays; ${c >= 1 ? `about ${Math.round(c)}¢` : 'under 1¢'} left for today`,
            ask_exits: 'From here you can go to', ask_new: 'not visited yet', ask_todo: 'Not talked to here yet', ask_someone: 'An unnamed event',
            ask_scenes: (n) => `Scenes here you have not seen: ${n}`, ask_nothing: 'Everything here seems done — ask in words what you are looking for',
            sheet_more: 'Expand', sheet_less: 'Collapse',
            goal_show: 'Show the way', goal_show_name: (n) => `Show the way: ${n}`, goal_take: 'Take me there', goal_stop: 'Stop', goal_again: 'Try again', goal_clear: 'Remove the marker', goal_target: 'Target',
            goal_steps: (n) => `${n} step${n === 1 ? '' : 's'}`, goal_away: (n) => `${T.goal_steps(n)} from here`, goal_walk: 'Walking to the target',
            goal_walk_key: 'Press any key to stop', goal_walk_touch: 'Touch the screen to stop',
            goal_here: 'Here', goal_here_sub: (n) => (n ? `${n} is in front of you. The rest is up to you` : 'The target is in front of you. The rest is up to you'), goal_stuck: 'The way is blocked', goal_stuck_sub: 'The marker stays, look for a way around yourself',
            goal_event: 'An event is in the way — the rest is up to you', goal_event_sub: 'A door or a trap stands on the road, and walking never steps onto those. Get to it yourself — the marker stays',
            goal_far: 'No way to walk there', goal_far_sub: 'There is no passage from you to the target on this map — it may open later. The marker stays',
            goal_where: 'Where to go', goal_list: 'List', where_title: 'Where to go', where_sub: 'places you can go — free',
            where_nothing: 'Nothing to show on this map: no exits and nobody you have not finished talking to. If you got here recently, turn on “Answers with spoilers” in Hints',
            where_notmap: 'The list is built from the map, and this is not the map: a battle, a menu or a conversation. Close it and try again',
            where_nobtn: 'Only what is on this map can be shown on screen. Nothing from the list is here: this map may not be in your Path yet. Turn on “Answers with spoilers” in Hints',
            ask_src: {
                event: (x) => (x.place && x.event ? `${x.place}, event "${x.event}"` : x.place || `Event "${x.event}"`), ce: (x) => (x.event ? `Event "${x.event}"${x.place ? `, ${x.place}` : ''}` : x.place || 'Game event'),
                item: (x) => `Item "${x.event}"`, map: (x) => x.place, ending: (x) => `Ending "${x.event}"`, scene: (x) => `Scene "${x.title}"`,
                guide: (x) => `Walkthrough ${x.site || ''}`, person: (x) => x.event, endings: () => 'Endings of the game', exits: () => 'Where you can go',
                todo: () => 'Not done here yet', path: () => 'Your Path', unlock: () => 'A scene here you have not seen',
                near: () => 'Near you', party: () => 'Your party', lines: () => 'Last lines', recap: () => 'Previously in the game',
                ahead: (x) => (x.title ? `Scene "${x.title}"` : `Not seen yet: ${x.place || ''}${x.event ? `, event "${x.event}"` : ''}`),
            },
            badges_hint: {
                off: 'Answer choices look as in the game, without icons',
                danger: 'An icon on a choice that leads straight to game over, the title screen or a battle',
                all: 'Also a scene, another map and an answer you already picked. Gives away a little of the story',
            },
            near_label: 'Scene nearby', near_hint: 'A quiet line at the top on a map with a scene you haven’t seen yet. The scene’s name is not shown',
            scene_near: 'There is a scene here you haven’t seen yet',
            ease: 'Make this battle easier', ease_sub: 'Second defeat. Make it easier? Enemies get half the HP and attack',
            ease_moment: 'Before easing', ease_done: 'The battle is easier until you win. For a fair fight, go back to the moment “Before easing” in rewind',
            ease_no_moment: 'The battle is easier until you win, but the moment “Before easing” was not remembered', ease_failed: 'Could not make the battle easier: the cheat menu did not load',
            clean: 'Picture without text (V)', clean_back: 'Any key or tap brings the text back', clean_back_touch: 'Tap to bring the text back',
            mute: 'Mute (M)', mute_on: 'Sound off', mute_off: 'Sound on', turbo_on: 'Turbo ×3 — on the map and in battle', turbo_off: 'Turbo off',
            rewind: 'Rewind (⌫)', rewind_title: 'Rewind', rewind_hint: 'The game sets points by itself: before a scene, before a choice, before a battle, on a new map and every 10 minutes',
            rewind_over: 'Rewind?', rewind_over_hint: 'Game over: go back to a point before the defeat', rewind_keys: [['← →', 'choose'], ['Enter', 'play from here'], ['S', 'keep', 'keep'], ['Esc', 'close']],
            rewind_go: 'Play from here', rewind_answer: (a) => `last time: “${a}”`, choice_n: (n) => `option ${n}`, rewind_keep: 'Keep', rewind_kept: 'Kept', rewind_kept_note: 'Now it is your moment, newer points will not replace it', rewind_now: 'now',
            rewind_empty: 'No points yet. The game sets them by itself — before a scene, before a choice, before a battle, on a new map and every 10 minutes of play',
            rewind_failed: 'Couldn’t load the points', rewind_again: 'Try again', rewind_back_note: 'You are back. Changed your mind? The point “Before the rewind” is saved',
            why_scene: 'Before a scene', why_scene_short: 'scene',
            rewind_group: { lines: 'Lines', run: 'This playthrough', own: 'Mine', other: 'Other playthroughs' }, rewind_group_short: { other: 'Others' },
            why_cheat: 'Before a cheat', why_cheat_short: 'cheat',
            why_battle: 'Before a battle', why_choice: 'Before a choice', why_map: 'New map',
            why_battle_short: 'battle', why_choice_short: 'choice', why_map_short: 'map', why_timer_short: '10 min',
            why_back: 'Before the rewind', why_back_short: 'before rewind', why_exit: 'Where you left', why_exit_short: 'left',
            why_pin: 'Before no return', why_pin_short: 'no return', rewind_pinned: 'Protected', pin_saved: 'Saved before a choice with no way back, this spot will not be erased',
            rewind_gone: 'This point is gone — newer ones replaced it. Pick another',
            choice_cancel: 'declined',
            ago_now: 'just now', ago_min: (n) => `${n} min ago`, ago_h: (n) => `${n} h ago`,
            code_help: 'Help with the code', code_seen: 'Where these digits appeared', code_looking: 'Searching the scenes you saw…', code_none: 'These digits are not in any text you have seen',
            code_reveal: 'Show the answer', code_warn: 'This solves the puzzle. We will show the number the game checks your input against — you still type it in yourself.',
            code_yes: 'Show', code_no: 'Never mind', code_answer: 'The game expects', code_days: (n) => `${n} ${n === 1 ? 'day' : 'days'} ago`,
            whois: 'Who’s who', whois_scenes: (n) => `${n} ${n === 1 ? 'scene' : 'scenes'}`, whois_found: (n) => `${n} found`, whois_from_game: 'From the game',
            whois_start: 'From the start', whois_unmet: (n) => `Not met yet: ${n}`, whois_empty: 'Nobody yet: people show up here once you meet them', whois_loading: 'Loading…',
            whois_all_title: 'All people in the game', whois_met_title: 'People you have met', whois_all_link: 'All people', whois_grp: { main: 'Main', scenes: 'With scenes', minor: 'Minor' },
            whois_roles: (n) => `Unnamed: ${n}`, whois_more: (n) => `and ${n} more`, whois_here: 'Who’s here', whois_speaking: 'speaking', whois_new: { f: 'new', m: 'new', x: 'new' },
            whois_ready: { f: 'A scene with her can be unlocked now', m: 'A scene with him can be unlocked now', x: 'A scene can be unlocked now' },
            whois_tap_set: 'Tapping a name or face opens the card', whois_tap_hint: 'Tap the name to see who it is', whois_ingame_sub: 'icons on choices, scene nearby, tapping a name',
            whois_nums: { f: 'Her numbers', m: 'His numbers', x: 'Numbers' }, whois_next_h: { f: 'What’s next with her', m: 'What’s next with him', x: 'What’s next' },
            whois_next: (need) => `Next scene: ${need}`, whois_next_at: (place, need) => `Next scene — ${place}: ${need}`, whois_next_free: 'just reach the event',
            whois_need: { var: (n) => `${n.name} ${n.eq ? 'exactly' : 'from'} ${n.want}`, sw: (n) => `“${n.name}” ${n.want === false ? 'off' : 'on'}`, item: (n) => `item “${n.name}”`,
                self: () => 'the event already happened before', other: (n) => `“${n.name}”` },
            whois_now: (v) => `you have ${v}`, whois_here_map: { f: 'She is here, on this map', m: 'He is here, on this map', x: 'Here, on this map' },
            whois_scenes_btn: { f: 'Her scenes', m: 'His scenes', x: 'Scenes' }, whois_no_found: { f: 'No scenes with her found yet', m: 'No scenes with him found yet', x: 'No scenes found yet' },
        },
        de: {
            settings: 'Einstellungen', home: 'Zur Bibliothek', turbo: 'Turbo ×3 (T)', cheats: 'Cheat-Menü (C)', cheats_on: 'an',
            restart: 'Spiel neu starten', restart_confirm: 'Zum Neustart erneut drücken',
            loading: 'Spiel wird geladen…', loading_size: (n) => `Spiel wird geladen… ${n} MB`, tl_wait: 'Übersetze…',
            stretch: 'Bild strecken', smooth: 'Glättung', fullscreen: 'Vollbild',
            touch: 'Touch-Eingabe im Spiel',
            fps: 'FPS-Anzeige', spikes: 'Ruckel-Protokoll',
            shot_short: 'Moment', rewind_short: 'Rückspulen', clean_short: 'Ohne Text', restart_short: 'Neu starten', menu_game: 'Spiel', menu_screen: 'Bildschirm', menu_more: 'Mehr',
            stick: 'Joystick', prev: 'Vorheriger (Q)', next: 'Nächster (W)',
            skip: 'Vorspulen', skip_hint: 'Text vorspulen (Strg)', dash: 'Rennen', dash_hint: 'Rennen (Umschalt)',
            back: 'zurück', menu: 'Menü', back_hint: 'Zurück, Menü (X)', ok: 'ok', ok_hint: 'Auswählen (Z)', a_hint: 'Taste A',
            keys: 'Weitere Tasten', keys_abc: 'Ganze Tastatur',
            cap_auto: 'auto', cap_skip: 'vorspulen', cap_log: 'Verlauf', cap_hide: 'ausblenden',
            sync_busy: 'Synchronisiere…', sync_ok: 'Gespeichert',
            sync_offline: 'Warte auf Netz, lokal gespeichert',
            sync_lost: 'Keine Verbindung zum Server und kein Platz im Browser: Spiel nicht schließen, bis das Netz zurück ist',
            sync_error: 'Serverfehler',
            sync_conflict: 'Auf dem Server ist dieser Spielstand neuer, deiner liegt im Spielstand-Verlauf',
            fps_frame: 'Frame', fps_spikes: 'Ruckler', fps_line: (n, k) => `${n} FPS, Ruckler ${k}`,
            spikes_total: 'gesamt', spikes_clear: 'Leeren', spikes_cleared: 'Protokoll geleert', spikes_ms: 'ms', spikes_parallel: 'parallele Ereignisse', spikes_tex: 'Texturen',
            close: 'Schließen', hide: 'Ausblenden (H)', hide_back: 'Zurück mit H oder Tippen', hide_back_touch: 'Tippen zum Zurückkehren', together: 'Zusammen spielen',
            emote: 'Emote', emote_names: ['Ausruf', 'Frage', 'Musik', 'Herz', 'Wut', 'Schweiß', 'Frust', 'Schweigen', 'Idee', 'Schlaf'],
            // «In der Nähe» (api/public/ghosts.js): Panel mit vier Tabs. Codes der Sätze und Status nur am Ende anhängen: sie laufen als Zahlen durchs Netz
            nearby: 'In der Nähe', nearby_tabs: ['Blasen', 'Sätze', 'Leute', 'Geben'],
            phrases: ['Komm her', 'Warte', 'Gehen wir', 'Danke', 'Ja', 'Nein', 'Gleich zurück', 'Wieder da', 'Tschüss', 'Schau mal'],
            // Записки на карте (ghosts.js): номера шаблонов и слов ходят по сети и лежат в базе — только дописывать в конец, не переставлять.
            // {w} — только у первых пяти шаблонов (NEEDS_WORD в services/mapNotes.js)
            note_tab: 'Notiz',
            note_tpl: ['Voraus: {w}', 'Vorsicht: {w}', 'In der Nähe: {w}', 'Versuch: {w}', 'Benötigt: {w}', 'Hier speichern', 'Nicht hierher', 'Nochmal reden', 'Sackgasse', 'Später wiederkommen', 'Hier ist ein Geheimnis'],
            note_words: ['Truhe', 'Tür', 'Schlüssel', 'Boss', 'Falle', 'starker Gegner', 'Händler', 'Heilung', 'Durchgang', 'Ausgang', 'Treppe', 'Gegenstand', 'Geld', 'Hebel', 'Wand', 'Kampf', 'Szene', 'Ende', 'Entscheidung', 'Versteck'],
            note_what: 'Was', note_word: 'Wort', note_leave: 'Hier hinterlassen', note_named: 'Mit Namen unterschreiben', note_named_sub: 'Ohne Namen sehen andere „jemand“',
            note_someone: 'jemand', note_yours: 'Deine Notiz', note_helped: (n) => `geholfen: ${n}`, note_help: 'Hilfreich', note_marked: 'Markiert', note_remove: 'Entfernen',
            note_left: 'Notiz hinterlassen', note_removed: 'Notiz entfernt', note_walk_only: 'Nur möglich, wenn du frei auf der Karte gehst',
            note_no_map: 'Auf dieser Karte gehen keine Notizen', note_full_map: 'Du hast hier schon 3 Notizen', note_full_game: 'Du hast in diesem Spiel schon 40 Notizen',
            note_slow: 'Genug für heute: 15 Notizen pro Tag', note_err: 'Hat nicht geklappt: keine Verbindung', note_hidden: 'Notizen gehen, solange du in diesem Spiel sichtbar bist',
            st_names: ['', '', 'im Kampf', 'in einer Szene', 'im Menü', 'abwesend'],
            nearby_here: (n) => (n <= 1 ? 'neben dir' : `in der Nähe, ${T.goal_steps(n)}`), nearby_map: 'auf einer anderen Karte', nearby_title: 'im Menü oder auf dem Titelbild',
            nearby_empty: 'Sonst niemand in diesem Spiel', nearby_busy: 'Warte, bis die Szene endet', nearby_give_far: 'Geben geht bis 3 Schritte Abstand',
            nearby_too: (names, n) => `${names} ${n > 1 ? 'sind' : 'ist'} auch in diesem Spiel`, nearby_block: 'Blockieren', nearby_cancel: 'Abbrechen',
            nearby_block_ask: (name) => `Du und ${name} seht euch nicht mehr; aufheben unter Einstellungen, „Für andere“`,
            trade: 'Gegenstand geben', trade_to: 'Geben an', trade_what: (name) => `Geben an ${name}`, trade_none: 'Nichts zu geben',
            trade_items: 'Gegenstände', trade_weapons: 'Waffen', trade_armors: 'Rüstung', trade_offer: 'Anbieten', trade_less: 'Weniger', trade_more: 'Mehr',
            trade_wait: (name) => `Warten auf ${name}`, trade_withdraw: 'Zurückziehen',
            trade_ask: (name, what) => `${name} bietet an: ${what}`, trade_take: 'Nehmen', trade_no: 'Nein danke',
            trade_done_out: (name, what) => `Gegeben an ${name}: ${what}`, trade_done_in: (name, what) => `Erhalten von ${name}: ${what}`,
            trade_declined: (name) => `${name} hat abgelehnt`, trade_expired_out: 'Zeit abgelaufen, der Gegenstand bleibt bei dir', trade_expired_in: 'Zeit abgelaufen',
            trade_lacks: 'Diesen Gegenstand hast du nicht mehr', trade_full_out: (name) => `Bei ${name} ist kein Platz`, trade_full_in: 'Kein Platz im Beutel',
            trade_gone: (name) => `${name} ist gegangen`, trade_failed: 'Die Übergabe ist fehlgeschlagen.', trade_back: 'Der Gegenstand ist zurück bei dir.', trade_cancelled: 'Übergabe abgebrochen',
            trade_far: 'Zu weit weg', trade_busy: 'Gerade nicht möglich, bitte warten', trade_slow: 'Zu oft, bitte eine Minute warten', trade_err: 'Senden fehlgeschlagen',
            mark_saved: 'Moment gespeichert',
            ending_found: (n, total) => (total >= n ? `Ende gefunden — ${n} von ${total}` : 'Ende gefunden'),
            mark_blocked: 'Merken geht auf der Karte, nicht im Kampf oder in Menüs', mark_failed: 'Nicht gemerkt: keine Verbindung zum Server',
            mark_full: 'Zu viele Momente: entferne einige im Spielfenster',
            marks_loading: 'Lade…', mark_load_failed: 'Der Moment wurde nicht geladen',
            slot_load_failed: 'Der Spielstand wurde nicht geladen',
            shot: 'Moment merken (P)', shot_failed: 'Der Moment wurde nicht gemerkt',
            moment_saved: 'Moment gespeichert', shot_frame: 'Bild in den Bildern gespeichert', frame_battle: 'Kampfbeginn liegt in „Meine“',
            frame_battle_none: 'Im Kampf kann das Spiel nicht speichern', frame_menu: 'Im Menü kann das Spiel nicht speichern',
            moment_sign: 'Beschriften', moment_undo: 'Rückgängig', moment_sign_title: 'Beschriftung zum Moment', moment_sign_ph: 'Zum Beispiel: vor dem Schwertkauf',
            moment_sign_ok: 'Fertig', moment_sign_cancel: 'Abbrechen', moment_undone: 'Moment entfernt', moment_signed: 'Beschriftet',
            moment_full: 'Moment nicht gespeichert', moment_full_sub: (n) => `Kein Platz: ${n} von ${n}`, moment_full_hint: 'Entferne Überzählige im Spielfenster, Reiter „Momente“', frame_undone: 'Bild entfernt', frame_undone_battle: 'Bild entfernt. Der Kampfbeginn bleibt in „Meine Momente“',
            moment_undo_failed: 'Nicht entfernt: keine Verbindung zum Server', moment_sign_failed: 'Beschriftung nicht gespeichert', shots_full: 'Zu viele Bilder: entferne einige im Spielfenster',
            moment_tip: 'Alle Momente stehen im Spielfenster, Tab „Momente“. Zurückspulen — Rücktaste', moment_tip_touch: 'Alle Momente stehen im Spielfenster. Zurückspulen — Taste auf dem Bildschirm',
            pad_moment: 'Moment', pad_rewind: 'Spulen', pad_hide: 'Ausblenden', day_today: 'Heute', day_yesterday: 'Gestern',
            keys_title: 'In jedem Spiel der Bibliothek', keys_moment: 'P — Moment merken', keys_rewind: 'Rücktaste — Zurückspulen: das Spiel setzt selbst Punkte vor Szenen, Wahlen und Kämpfen', keys_touch: 'Tippen — weiter im Text. Alles andere: auf den Bildschirmtasten und unter dem Zahnrad', keys_touch_hide: 'Mit zwei Fingern — Spiel ausblenden', keys_cheats: 'C — Cheat-Menü',
            keys_skip: 'Strg (halten) — Text überspringen', keys_auto: 'A — Auto-Text: Seiten blättern von selbst und warten, bis die Stimme fertig ist',
            keys_clean: 'V — das Bild ohne Textfenster; jede Taste holt es zurück', keys_turbo: 'T — Turbo ×3 auf der Karte und im Kampf', keys_mute: 'M — Ton aus',
            keys_hide: 'H — Spiel ausblenden', keys_help: 'Tasten', keys_pad: 'Gamepad: RT (halten) — überspringen, LT — zurückspulen, Back — Moment, Start — Spielmenü',
            keys_touch_hold: 'Finger halten — der Text läuft, solange du hältst', keys_touch_up: 'Nach oben wischen — das Bild ohne Text',
            keys_touch_edge: 'Nach links wischen — frühere Zeilen', keys_wheel: 'Mausrad hoch — frühere Zeilen',
            keys_rmb: 'Rechte Taste (halten) — das Bild ohne Text',
            answer_again: 'Zum Antworten noch einmal tippen',
            gestures_hint: 'Finger halten — der Text läuft. Nach oben wischen — Bild ohne Text, nach links — frühere Zeilen',
            awake_off: 'Der Bildschirm kann ausgehen', awake_why: 'Dieser Browser lässt das Spiel den Bildschirm nicht anlassen. Stell die automatische Sperre in den Telefoneinstellungen länger ein oder öffne die Bibliothek über eine https://-Adresse',
            auto: 'Auto-Text (A)', auto_on: 'Auto-Text an: Seiten blättern von selbst', auto_off: 'Auto-Text aus',
            instant: 'Text sofort', instant_on: 'Text sofort an: die Seite erscheint auf einmal', instant_off: 'Text sofort aus',
            pace: 'Auto-Text-Tempo', paces: ['Sehr langsam', 'Langsam', 'Normal', 'Schnell', 'Sehr schnell'],
            gallery_menu: 'Galerie', skip_read: 'Nur Gelesenes überspringen',
            hints: 'Hinweise', hints_back: 'Hinweise', hints_author: 'Vom Autor', hints_other: 'Weitere Dateien', hints_guides: 'Komplettlösungen', hints_note: 'Meine Notiz',
            hints_empty: 'Im Spielordner liegen keine Hinweise des Autors, und es wurden keine Komplettlösungen gefunden. Unten kannst du eine eigene Notiz schreiben.', hints_note_ph: 'Was man nicht vergessen sollte: ein Code, ein Ort, wen man suchen muss',
            hints_saved: 'Notiz gespeichert', hints_save_failed: 'Notiz nicht gespeichert', hints_failed: 'Hinweise konnten nicht geladen werden', hints_doc_failed: 'Die Datei ließ sich nicht öffnen',
            // Перевод памяток автора (setupHints, docTlBox)
            dtl_go: (usd) => `Notizen des Autors übersetzen${usd == null ? '' : ` — ${usd < 0.001 ? 'unter 0,1 ¢' : `etwa ${(usd * 100).toLocaleString('de', { maximumFractionDigits: usd < 0.1 ? 1 : 0 })} ¢`}`}`,
            dtl_hint: 'Das Sprachmodell übersetzt die Notizen des Autors einmal: Die Übersetzung sieht jeder, der das Spiel öffnet', dtl_running: (done, total) => `Übersetze: ${done} von ${total}`,
            dtl_why: { key: 'Das Sprachmodell lehnt den Schlüssel ab', quota: 'Auf dem Konto des Sprachmodells ist kein Geld mehr', busy: 'Das Sprachmodell antwortet nicht — später versuchen', 'no-engine': 'Kein Schlüssel für das Sprachmodell', 'owner-only': 'Nur für den Administrator' },
            dtl_tl: 'Übersetzung', dtl_orig: 'Original', dtl_note: (n, cut) => [n ? `Nicht übersetzte Zeilen: ${n}` : '', cut ? 'Nur der Anfang der Datei ist übersetzt' : ''].filter(Boolean).join('. ') || 'Vom Sprachmodell übersetzt',
            hints_ingame: 'Im Spiel selbst', badges_label: 'Symbole an Antworten', badges: { off: 'Aus', danger: 'Riskante', all: 'Alle' },
            // „Das Spiel fragen“ (setupHints, askBlock)
            ask_title: 'Das Spiel fragen', ask_ph: 'Wo ist der Kellerschlüssel? Wohin als Nächstes?', ask_search_ph: 'Wörter aus dem Spiel: Schlüssel, Keller, ein Name', ask_send: 'Fragen',
            ask_next: 'Wie geht es weiter?', ask_spoil: 'Antworten mit Spoilern', ask_busy: 'Suche im Spieltext…', ask_building: 'Ich sammle den Spieltext — frag in einer Minute noch einmal',
            ask_failed: 'Fragen hat nicht geklappt — versuch es noch einmal', ask_none: 'In dem, was du gesehen hast, steht dazu nichts', ask_none_all: 'Im Spieltext steht dazu nichts',
            ask_noplace: 'Diese Karte steht nicht in den Spieldaten', ask_search: 'Im Spieltext gefunden', ask_more_go: 'Mit Spoilern zeigen',
            ask_more: (g, s) => `Die Wörter der Frage kommen auch ${[g ? `später im Spiel (${g})` : '', s ? `in der Komplettlösung (${s})` : ''].filter(Boolean).join(' und ')} vor`,
            ask_why: { 'no-engine': 'Kein Schlüssel für das Sprachmodell — nur Suche im Spieltext', 'ask-off': 'Der Besitzer hat Antworten nicht eingeschaltet — Suche im Spieltext',
                'ask-cap': 'Die Antworten für heute sind aufgebraucht — Suche im Spieltext', 'ask-limit': 'Du hast heute 40 Mal gefragt — ab hier Suche im Spieltext' },
            ask_price: (usd) => (usd < 0.001 ? 'Eine Frage kostet unter 0,1 ¢' : `Eine Frage kostet etwa ${(usd * 100).toLocaleString('de', { maximumFractionDigits: 1 })} ¢`),
            ask_next_price: (usd) => `Wie geht es weiter — ${usd < 0.001 ? 'unter 0,1 ¢' : `etwa ${(usd * 100).toLocaleString('de', { maximumFractionDigits: 1 })} ¢`}`,
            ask_people: (c) => `Der Besitzer zahlt; für heute noch ${c >= 1 ? `etwa ${Math.round(c)} ¢` : 'unter 1 ¢'}`,
            ask_exits: 'Von hier aus geht es nach', ask_new: 'noch nicht besucht', ask_todo: 'Hier noch nicht gesprochen', ask_someone: 'Ein Ereignis ohne Namen',
            ask_scenes: (n) => `Szenen hier, die du nicht gesehen hast: ${n}`, ask_nothing: 'Hier scheint alles erledigt — frag lieber in Worten, was du suchst',
            sheet_more: 'Ausklappen', sheet_less: 'Einklappen',
            goal_show: 'Weg zeigen', goal_show_name: (n) => `Weg zeigen: ${n}`, goal_take: 'Bring mich hin', goal_stop: 'Stopp', goal_again: 'Noch mal', goal_clear: 'Markierung entfernen', goal_target: 'Ziel',
            goal_steps: (n) => `${n} Schritt${n === 1 ? '' : 'e'}`, goal_away: (n) => `${T.goal_steps(n)} von hier`, goal_walk: 'Ich gehe zum Ziel',
            goal_walk_key: 'Beliebige Taste drücken, um anzuhalten', goal_walk_touch: 'Bildschirm berühren, um anzuhalten',
            goal_here: 'Angekommen', goal_here_sub: (n) => (n ? `${n} steht vor dir. Den Rest machst du selbst` : 'Das Ziel steht vor dir. Den Rest machst du selbst'), goal_stuck: 'Hier geht es nicht weiter', goal_stuck_sub: 'Die Markierung bleibt, such selbst einen Umweg',
            goal_event: 'Ein Ereignis steht im Weg — den Rest machst du selbst', goal_event_sub: 'Auf dem Weg liegt eine Tür oder Falle, und das Laufen betritt solche Felder nie. Geh selbst hin — die Markierung bleibt',
            goal_far: 'Zu Fuß nicht erreichbar', goal_far_sub: 'Von dir zum Ziel gibt es auf dieser Karte keinen Durchgang — vielleicht öffnet er sich später. Die Markierung bleibt',
            goal_where: 'Wohin gehen', goal_list: 'Liste', where_title: 'Wohin gehen', where_sub: 'Orte, wohin du gehen kannst — gratis',
            where_nothing: 'Auf dieser Karte gibt es nichts zu zeigen: keine Ausgänge und niemand, mit dem du nicht fertig gesprochen hast. Warst du gerade erst hier, schalte in den Hinweisen „Antworten mit Spoilern“ ein',
            where_notmap: 'Die Liste entsteht aus der Karte, und gerade ist keine Karte offen: Kampf, Menü oder Gespräch. Schließen und noch einmal versuchen',
            where_nobtn: 'Auf dem Bildschirm lässt sich nur zeigen, was auf dieser Karte liegt. Nichts aus der Liste ist hier: Vielleicht fehlt die Karte noch in deinem Weg. Schalte in den Hinweisen „Antworten mit Spoilern“ ein',
            ask_src: {
                event: (x) => (x.place && x.event ? `${x.place}, Ereignis „${x.event}“` : x.place || `Ereignis „${x.event}“`), ce: (x) => (x.event ? `Ereignis „${x.event}“${x.place ? `, ${x.place}` : ''}` : x.place || 'Spielereignis'),
                item: (x) => `Gegenstand „${x.event}“`, map: (x) => x.place, ending: (x) => `Ende „${x.event}“`, scene: (x) => `Szene „${x.title}“`,
                guide: (x) => `Komplettlösung ${x.site || ''}`, person: (x) => x.event, endings: () => 'Enden des Spiels', exits: () => 'Wohin es geht',
                todo: () => 'Hier noch nicht erledigt', path: () => 'Dein „Weg“', unlock: () => 'Eine Szene hier, die du nicht gesehen hast',
                near: () => 'In deiner Nähe', party: () => 'Deine Gruppe', lines: () => 'Letzte Zeilen', recap: () => '„Bisher im Spiel“',
                ahead: (x) => (x.title ? `Szene „${x.title}“` : `Noch nicht gesehen: ${x.place || ''}${x.event ? `, Ereignis „${x.event}“` : ''}`),
            },
            badges_hint: {
                off: 'Antworten wie im Spiel, ohne Symbole',
                danger: 'Ein Symbol an einer Antwort, nach der sofort Game Over, der Titelbildschirm oder ein Kampf kommt',
                all: 'Dazu Szene, andere Karte und eine Antwort, die du schon gewählt hast. Verrät ein wenig von der Geschichte',
            },
            near_label: 'Szene in der Nähe', near_hint: 'Eine leise Zeile oben auf einer Karte mit einer Szene, die du noch nicht gesehen hast. Ohne Namen der Szene',
            scene_near: 'Hier gibt es eine Szene, die du noch nicht gesehen hast',
            ease: 'Diesen Kampf erleichtern', ease_sub: 'Zweite Niederlage. Erleichtern? Gegner haben halb so viel HP und Angriff',
            ease_moment: 'Vor der Erleichterung', ease_done: 'Der Kampf ist bis zum Sieg erleichtert. Für einen fairen Kampf — zurück zum Moment „Vor der Erleichterung“ beim Zurückspulen',
            ease_no_moment: 'Der Kampf ist bis zum Sieg erleichtert, aber der Moment „Vor der Erleichterung“ wurde nicht gemerkt', ease_failed: 'Kampf ließ sich nicht erleichtern: Das Cheat-Menü wurde nicht geladen',
            clean: 'Bild ohne Text (V)', clean_back: 'Jede Taste oder Tippen holt den Text zurück', clean_back_touch: 'Tippen holt den Text zurück',
            mute: 'Ton aus (M)', mute_on: 'Ton aus', mute_off: 'Ton an', turbo_on: 'Turbo ×3 — auf der Karte und im Kampf', turbo_off: 'Turbo aus',
            rewind: 'Zurückspulen (⌫)', rewind_title: 'Zurückspulen', rewind_hint: 'Das Spiel setzt die Punkte selbst: vor einer Szene, vor einer Wahl, vor einem Kampf, auf einer neuen Karte und alle 10 Minuten',
            rewind_over: 'Zurückspulen?', rewind_over_hint: 'Game Over: geh zu einem Punkt vor der Niederlage zurück', rewind_keys: [['← →', 'wählen'], ['Enter', 'von hier spielen'], ['S', 'behalten', 'keep'], ['Esc', 'schließen']],
            rewind_go: 'Von hier spielen', rewind_answer: (a) => `letztes Mal: „${a}“`, choice_n: (n) => `Option ${n}`, rewind_keep: 'Behalten', rewind_kept: 'Wird behalten', rewind_kept_note: 'Jetzt dein Moment, neuere Punkte ersetzen ihn nicht', rewind_now: 'jetzt',
            rewind_empty: 'Noch keine Punkte. Das Spiel setzt sie selbst — vor einer Szene, vor einer Wahl, vor einem Kampf, auf einer neuen Karte und alle 10 Spielminuten',
            rewind_failed: 'Punkte nicht geladen', rewind_again: 'Erneut versuchen', rewind_back_note: 'Du bist zurück. Anders überlegt? Der Punkt „Vor dem Zurückspulen“ ist gespeichert',
            why_scene: 'Vor der Szene', why_scene_short: 'Szene',
            rewind_group: { lines: 'Zeilen', run: 'Dieser Durchlauf', own: 'Meine', other: 'Andere Durchläufe' }, rewind_group_short: { other: 'Andere' },
            why_cheat: 'Vor dem Cheat', why_cheat_short: 'Cheat',
            why_battle: 'Vor dem Kampf', why_choice: 'Vor der Wahl', why_map: 'Neue Karte',
            why_battle_short: 'Kampf', why_choice_short: 'Wahl', why_map_short: 'Karte', why_timer_short: '10 Min',
            why_back: 'Vor dem Zurückspulen', why_back_short: 'davor', why_exit: 'Wo du aufgehört hast', why_exit_short: 'Ende',
            why_pin: 'Vor dem Unumkehrbaren', why_pin_short: 'unumkehrbar', rewind_pinned: 'Geschützt', pin_saved: 'Vor einer unumkehrbaren Wahl gespeichert, diese Stelle wird nicht gelöscht',
            rewind_gone: 'Diesen Punkt gibt es nicht mehr — neuere haben ihn ersetzt. Wähle einen anderen',
            choice_cancel: 'abgelehnt',
            ago_now: 'gerade eben', ago_min: (n) => `vor ${n} Min`, ago_h: (n) => `vor ${n} Std`,
            code_help: 'Hilfe zum Code', code_seen: 'Wo diese Ziffern vorkamen', code_looking: 'Suche in den gesehenen Szenen…', code_none: 'Diese Ziffern stehen in keinem Text, den du gesehen hast',
            code_reveal: 'Lösung zeigen', code_warn: 'Das löst das Rätsel. Wir zeigen die Zahl, mit der das Spiel deine Eingabe vergleicht — eintippen musst du sie selbst.',
            code_yes: 'Zeigen', code_no: 'Lieber nicht', code_answer: 'Das Spiel erwartet', code_days: (n) => `vor ${n} ${n === 1 ? 'Tag' : 'Tagen'}`,
            whois: 'Wer ist wer', whois_scenes: (n) => `${n} ${n === 1 ? 'Szene' : 'Szenen'}`, whois_found: (n) => `${n} gefunden`, whois_from_game: 'Aus dem Spiel',
            whois_start: 'Von Anfang an', whois_unmet: (n) => `Noch nicht getroffen: ${n}`, whois_empty: 'Noch niemand: Figuren erscheinen hier, sobald du sie triffst', whois_loading: 'Lädt…',
            whois_all_title: 'Alle Figuren des Spiels', whois_met_title: 'Wen du getroffen hast', whois_all_link: 'Alle Figuren', whois_grp: { main: 'Hauptfiguren', scenes: 'Mit Szenen', minor: 'Nebenfiguren' },
            whois_roles: (n) => `Ohne Namen: ${n}`, whois_more: (n) => `und ${n} weitere`, whois_here: 'Wer ist hier', whois_speaking: 'spricht', whois_new: { f: 'neu', m: 'neu', x: 'neu' },
            whois_ready: { f: 'Eine Szene mit ihr lässt sich jetzt öffnen', m: 'Eine Szene mit ihm lässt sich jetzt öffnen', x: 'Eine Szene lässt sich jetzt öffnen' },
            whois_tap_set: 'Tippen auf Namen oder Gesicht öffnet die Karte', whois_tap_hint: 'Tippe auf den Namen — wer ist das', whois_ingame_sub: 'Symbole an Antworten, Szene in der Nähe, Tippen auf Namen',
            whois_nums: { f: 'Ihre Werte', m: 'Seine Werte', x: 'Werte' }, whois_next_h: { f: 'Wie es mit ihr weitergeht', m: 'Wie es mit ihm weitergeht', x: 'Wie es weitergeht' },
            whois_next: (need) => `Nächste Szene: ${need}`, whois_next_at: (place, need) => `Nächste Szene — ${place}: ${need}`, whois_next_free: 'einfach zum Ereignis gehen',
            whois_need: { var: (n) => `${n.name} ${n.eq ? 'genau' : 'ab'} ${n.want}`, sw: (n) => `„${n.name}“ ${n.want === false ? 'aus' : 'an'}`, item: (n) => `Gegenstand „${n.name}“`,
                self: () => 'das Ereignis war schon einmal', other: (n) => `„${n.name}“` },
            whois_now: (v) => `du hast ${v}`, whois_here_map: { f: 'Sie ist hier, auf dieser Karte', m: 'Er ist hier, auf dieser Karte', x: 'Hier, auf dieser Karte' },
            whois_scenes_btn: { f: 'Ihre Szenen', m: 'Seine Szenen', x: 'Szenen' }, whois_no_found: { f: 'Noch keine Szenen mit ihr gefunden', m: 'Noch keine Szenen mit ihm gefunden', x: 'Noch keine Szenen gefunden' },
        },
    };
    const T = UI_TEXT[(() => {
        const known = (v) => Object.keys(UI_TEXT).includes(v);
        let lang = null;
        try { lang = new URLSearchParams(location.search).get('lang'); } catch (_) {}
        if (!known(lang)) try { lang = localStorage.getItem('rpg_lang'); } catch (_) {}
        return known(lang) ? lang : 'en';   // Без ?lang игру открывают только мимо библиотеки: она передаёт язык всегда
    })()];

    // ============================================================================
    // ВИД ОКОН ПОВЕРХ ИГРЫ — как у библиотеки
    // ============================================================================
    // Меню ⚙, перемотка, подсказки, плашки и чит-меню — в цветах, скруглениях и шрифтах библиотеки, а не каждое по-своему
    // (было второе, более жёлтое золото, белый текст, системный шрифт и 13 разных скруглений). CSS библиотеки на странице игры нет:
    // её значения (frontend/src/styles/base.css, :root) скопированы сюда под теми же именами с приставкой mk- — своё имя не
    // задевает переменные самой игры. Тест «окна поверх игры» сверяет их с base.css: поменялись там — поменять и здесь.
    // Шрифт — тот же файл Fira Sans, его отдаёт сервер игр (/ui-fonts, routes/play.js), под своими именами: игра,
    // которая сама пишет «Fira Sans», нашего файла не получит. Браузер качает их, только когда окно на экране; не пришли —
    // системный шрифт
    const UI_LOOK = `
        @font-face { font-family: 'MimikinUI'; font-weight: 400; font-display: swap; src: url('/ui-fonts/fira-sans-cyrillic-400-normal.woff2') format('woff2'); unicode-range: U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116; }
        @font-face { font-family: 'MimikinUI'; font-weight: 400; font-display: swap; src: url('/ui-fonts/fira-sans-latin-400-normal.woff2') format('woff2'); unicode-range: U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD; }
        @font-face { font-family: 'MimikinUI'; font-weight: 500; font-display: swap; src: url('/ui-fonts/fira-sans-cyrillic-500-normal.woff2') format('woff2'); unicode-range: U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116; }
        @font-face { font-family: 'MimikinUI'; font-weight: 500; font-display: swap; src: url('/ui-fonts/fira-sans-latin-500-normal.woff2') format('woff2'); unicode-range: U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD; }
        @font-face { font-family: 'MimikinUI'; font-weight: 600; font-display: swap; src: url('/ui-fonts/fira-sans-cyrillic-600-normal.woff2') format('woff2'); unicode-range: U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116; }
        @font-face { font-family: 'MimikinUI'; font-weight: 600; font-display: swap; src: url('/ui-fonts/fira-sans-latin-600-normal.woff2') format('woff2'); unicode-range: U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD; }
        @font-face { font-family: 'MimikinUI'; font-weight: 700; font-display: swap; src: url('/ui-fonts/fira-sans-cyrillic-700-normal.woff2') format('woff2'); unicode-range: U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116; }
        @font-face { font-family: 'MimikinUI'; font-weight: 700; font-display: swap; src: url('/ui-fonts/fira-sans-latin-700-normal.woff2') format('woff2'); unicode-range: U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD; }
        :root {
            --mk-font: 'MimikinUI', system-ui, -apple-system, 'Segoe UI', Roboto, 'Hiragino Sans', 'Noto Sans JP', 'Noto Sans KR', sans-serif;
            --mk-gold: #c9a84c; --mk-gold-light: #e0bf66; --mk-gold-dim: #826737; --mk-gold-muted: #aa8844;
            --mk-gold-wash: rgba(201,168,76,0.045); --mk-gold-fill: rgba(201,168,76,0.08); --mk-gold-line: rgba(201,168,76,0.3); --mk-gold-line-strong: rgba(201,168,76,0.6);
            /* Как в библиотеке (base.css): край окна и тонкие линии внутри — кость, не золото; меню — на ступень выше окна */
            --mk-line-window: rgba(232,210,160,0.14); --mk-hair: rgba(232,210,160,0.10);
            --mk-bg-deep: #080706; --mk-bg-card: #171512; --mk-bg-raise: #1c1a17; --mk-plate: rgba(8,7,6,0.92); --mk-line-pic: rgba(232,210,160,0.22); --mk-warn: #eca667; --mk-text-faint: #958872; --mk-flash: #fff6dc;
            --mk-text: #e8dfc8; --mk-text-dim: #b6aa8f; --mk-line-chip: rgba(201,168,76,0.3);
            --mk-danger: #dc7a5c; --mk-ok: #a5cda5;
            --mk-radius-xs: 3px; --mk-radius-sm: 6px; --mk-radius-lg: 12px; --mk-radius-pill: 999px;
        }
        /* Плашка поверх игры — одна на всё («Перевожу…», «Загрузка игры…», сохранение, сообщения): тёмная, тонкая золотая рамка */
        ._mk_plate { box-sizing: border-box; padding: 7px 12px; border: 1px solid var(--mk-line-window); border-radius: var(--mk-radius-sm); background: var(--mk-plate);
            color: var(--mk-text); font: 500 13px/1.35 var(--mk-font); letter-spacing: 0; }
        /* Идёт работа — три золотых пикселя, как пиксельный мимик библиотеки: яркий шагает раз в 320 мс (кратно его кадру, 80 мс) */
        ._mk_dots { display: flex; align-items: center; }
        ._mk_dots::before { content: ''; flex-shrink: 0; width: 4px; height: 4px; margin-right: 20px; background: var(--mk-gold);
            box-shadow: 6px 0 0 var(--mk-gold-line-strong), 12px 0 0 var(--mk-gold-line); animation: _mk_dots 0.96s steps(1) infinite; }
        @keyframes _mk_dots {
            33% { background: var(--mk-gold-line); box-shadow: 6px 0 0 var(--mk-gold), 12px 0 0 var(--mk-gold-line-strong); }
            67% { background: var(--mk-gold-line-strong); box-shadow: 6px 0 0 var(--mk-gold-line), 12px 0 0 var(--mk-gold); }
        }
        @media (prefers-reduced-motion: reduce) { ._mk_dots::before { animation: none; } }
        /* Клавиша — одна на всё (меню ⚙, перемотка): рамка с толстой нижней гранью, как kbd в библиотеке */
        ._mk_key { flex-shrink: 0; box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center; min-width: 22px; height: 22px; padding: 0 5px;
            border: 1px solid var(--mk-gold-line); border-bottom-width: 2px; border-radius: var(--mk-radius-xs); background: none; color: var(--mk-gold-muted);
            font: 500 12px/1 var(--mk-font); white-space: nowrap; }
        /* Закрыть — круглая, как кнопка ⚙ рядом, и крестик значком: символ «×» каждый шрифт рисует по-своему */
        ._mk_x { flex-shrink: 0; box-sizing: border-box; width: 40px; min-width: 40px; height: 40px; padding: 0; display: flex; align-items: center; justify-content: center;
            border-radius: 50%; border: 1px solid var(--mk-line-pic); background: rgba(8,7,6,0.7); color: var(--mk-text); cursor: pointer; }
        ._mk_x svg { width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; }
        @media (hover: hover) { ._mk_x:hover { border-color: var(--mk-gold-line-strong); color: var(--mk-gold-light); } }
        ._mk_x:active { border-color: var(--mk-gold-line-strong); color: var(--mk-gold-light); }
        /* Палец — не меньше 44 px (общее правило библиотеки, --btn-h на телефоне) */
        @media (hover: none), (pointer: coarse) { ._mk_x { width: 44px; min-width: 44px; height: 44px; } }
    `;
    function setupUiLook() {
        if (typeof document === 'undefined' || document.getElementById('_mk_look')) return;
        const style = document.createElement('style');
        style.id = '_mk_look';
        style.textContent = UI_LOOK;
        (document.head || document.documentElement).appendChild(style);
    }

    // Имя игры для её данных — папка игры. Её называет сервер (window.__RPG), без него — первая часть
    // адреса. Раньше имя «чинилось»: всё, кроме латиницы, кириллицы и цифр, становилось «_», и у
    // японских названий выходили одни подчёркивания — две игры с названиями одной длины делили бы
    // сейвы. Сервер перенёс сейвы под настоящие имена; LEGACY_GAME_ID — прежнее, для очереди сейвов
    const GAME_ID = (() => {
        if (window.__RPG && window.__RPG.id) return String(window.__RPG.id);
        const first = location.pathname.split('/').filter(Boolean)[0] || '';
        try { return decodeURIComponent(first) || 'unknown'; } catch (_) { return first || 'unknown'; }
    })();
    const LEGACY_GAME_ID = GAME_ID.replace(/[^a-zA-Z0-9._\-а-яА-Я]/g, '_');
    // Не владелец: сервер называет человека (window.__RPG.who). Хранилище браузера общее у всех, кто сидит в одном
    // браузере, поэтому всё, что игра кладёт в него, живёт под его именем — чужой сейв из кэша человеку не подставится.
    // У владельца WHO пуст, и ключи те же, что всегда
    const WHO = (window.__RPG && window.__RPG.who) ? String(window.__RPG.who).replace(/[^a-zA-Z0-9_-]/g, '') : '';

    // Настройки, которые запоминаются для каждой игры: «Касания по игре», «Растянуть экран»,
    // раскрытая клавиатура в полоске ⌨. Раньше они сбрасывались при каждом запуске, и в
    // игре, которой нужны касания, это приходилось включать заново. Хранятся в браузере:
    // на телефоне и на компьютере они и должны быть разными
    const gameSettings = (() => {
        const key = 'rpgfix_game_' + GAME_ID;
        let data = {};
        // Раньше ключом была первая часть адреса как есть, в %-кодировке
        try { data = JSON.parse(localStorage.getItem(key) || localStorage.getItem('rpgfix_game_' + encodeURIComponent(GAME_ID)) || '{}') || {}; } catch (_) {}
        return {
            get: (name) => data[name],
            set: (name, value) => {
                data[name] = value;
                try { localStorage.setItem(key, JSON.stringify(data)); } catch (_) {}
            },
        };
    })();

    // Журнал ошибок игры — на сервер, а оттуда в «Ревизию»: игра, упавшая на телефоне, видна без
    // ручной проверки каждой. Ловим ошибки страницы, отклонённые обещания и то, что движок сам
    // показывает на экране ошибки (SceneManager.catchException, «Failed to load»). Одну и ту же — раз,
    // всего за сеанс — не больше 15
    // Проверка игры (setupSelfTest, ?mimikin-check=1) ничего не пишет — с первой строки: хранилище браузера
    // (сейвы и настройки, и через него облако библиотеки), запросы сохранений и журнала на сервер.
    // Проверка идёт на том же адресе, что и обычная игра, — иначе плагин автосейва записал бы в данные игрока
    (function blockWritesInCheck() {
        if (!/[?&]mimikin-check=1(?:&|$)/.test(location.search)) return;
        try {
            const noop = function() {};
            Storage.prototype.setItem = noop;
            Storage.prototype.removeItem = noop;
            Storage.prototype.clear = noop;
        } catch (e) { /* без хранилища — и писать некуда */ }
        const blocked = (url, method) => method && String(method).toUpperCase() !== 'GET' && /\/(saves|errors|journal|marks)\//.test(String(url));
        const fetch0 = window.fetch;
        if (fetch0) {
            window.fetch = function(input, init) {
                const url = typeof input === 'string' ? input : (input && input.url) || '';
                const method = (init && init.method) || (input && input.method) || 'GET';
                if (blocked(url, method)) return Promise.resolve(new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }));
                return fetch0.apply(this, arguments);
            };
        }
        const open0 = XMLHttpRequest.prototype.open;
        const send0 = XMLHttpRequest.prototype.send;
        XMLHttpRequest.prototype.open = function(method, url) { this.__rpgBlocked = blocked(url, method); return open0.apply(this, arguments); };
        XMLHttpRequest.prototype.send = function() { if (this.__rpgBlocked) return; return send0.apply(this, arguments); };
        if (navigator.sendBeacon) navigator.sendBeacon = function() { return true; };
    })();

    (function setupErrorReports() {
        const base = (window.__RPG && window.__RPG.errors) || '/api/errors';
        const url = `${base}/${encodeURIComponent(GAME_ID)}`;
        const sent = new Set();
        const scene = () => { try { return SceneManager._scene.constructor.name; } catch (_) { return ''; } };
        const report = (kind, message, source, line, stack) => {
            message = String(message || '').slice(0, 500);
            if (!message || /^Script error\.?$/i.test(message) || /ResizeObserver loop/i.test(message)) return;
            // Проверка игры (setupSelfTest): ошибки — в её итог, журнал игры не засоряем
            if (window.__RPG && window.__RPG.selftest) {
                const list = window.__RPG.selftest.errors;
                if (list.length < 20 && !list.some((x) => x.message === message && x.source === (source || ''))) list.push({ kind, message, source: String(source || '').slice(0, 300) });
                return;
            }
            const sig = `${kind}|${message}|${source || ''}|${line || 0}`;
            if (sent.has(sig) || sent.size >= 15) return;
            sent.add(sig);
            let standalone = false;
            try { standalone = !!(navigator.standalone || matchMedia('(display-mode: standalone)').matches); } catch (_) {}
            try {
                fetch(url, {
                    method: 'POST', keepalive: true, credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ kind, message, source: String(source || '').slice(0, 300), line: line || 0, stack: String(stack || '').slice(0, 2000), scene: scene(), standalone }),
                }).catch(() => {});
            } catch (_) {}
        };
        // Сторож загрузки (setupLoadingHint) пишет в тот же журнал, kind 'hang'
        window.__rpgReport = report;
        // Игра встала — окну библиотеки (GameFrame): поверх неё экран «Игра остановилась» с кнопками. Вызов catchException ещё не
        // остановка: плагин может подменить его и проглотить ошибку, игра пойдёт дальше, и тревога была бы ложной. Настоящая
        // остановка — SceneManager.stop() у MV и MZ ставит _stopped; проверяем после того, как оригинал и плагины отработали.
        // Пропавший звук и картинка сюда не попадают: они не останавливают движок. Без рамки (GAME_ISOLATION=off) экрана нет
        let crashSent = false;
        const announceCrash = (e) => {
            if (crashSent || window.parent === window || (window.__RPG && window.__RPG.selftest)) return;
            setTimeout(() => {
                // MV ставит SceneManager._stopped; MZ только останавливает PIXI-тикер (Graphics.stopGameLoop → _app.stop())
                let stopped = false;
                try { stopped = typeof SceneManager !== 'undefined' && SceneManager._stopped === true; } catch (_) {}
                try { if (!stopped && typeof Graphics !== 'undefined' && Graphics._app && Graphics._app.ticker) stopped = Graphics._app.ticker.started === false; } catch (_) {}
                if (crashSent || !stopped) return;
                crashSent = true;
                const stack = String((e && e.stack) || '');
                const at = stack.match(/\/plugins\/([^\/\s:)?#]+\.js)[^\n]*?:(\d+):\d+/) || stack.match(/\/plugins\/([^\/\s:)?#]+\.js)/) || [];
                let engine = '';
                try { engine = typeof Utils !== 'undefined' ? String(Utils.RPGMAKER_NAME || '') : ''; } catch (_) {}
                // Имя плагина из адреса: «%» без пары в имени не должен сорвать сообщение
                let plugin = at[1] || '';
                try { plugin = decodeURIComponent(plugin); } catch (_) { /* как есть */ }
                try {
                    window.parent.postMessage({
                        type: 'rpg:crashed', message: String((e && (e.message || e.name)) || e || '').slice(0, 300),
                        plugin: plugin.slice(0, 80), line: Number(at[2]) || 0, engine: engine.slice(0, 20), scene: scene(),
                    }, '*');
                } catch (_) { /* без рамки */ }
            }, 400);
        };
        window.addEventListener('error', (e) => {
            if (!(e instanceof ErrorEvent)) return;   // не загрузилась картинка или скрипт — это не ошибка кода
            report('error', e.message, e.filename, e.lineno, e.error && e.error.stack);
            // Ошибка страницы тоже останавливает движок (SceneManager.onError), в том числе при загрузке плагина
            announceCrash(e.error && e.error.stack ? e.error : { message: e.message, stack: e.filename ? `at ${e.filename}:${e.lineno || 0}:1` : '' });
        });
        window.addEventListener('unhandledrejection', (e) => {
            const r = e.reason;
            report('rejection', (r && (r.message || r.toString())) || 'Promise rejected', '', 0, r && r.stack);
        });
        // Плагины (YEP Core и другие, у трети игр) заменяют catchException уже после нас: обычная обёртка терялась, и
        // падение игры не попадало в журнал. Поэтому свойство-ловушка: что бы плагин ни присвоил, вызов идёт через нас.
        // Плагин, что сохранил прежнюю функцию и зовёт её из своей, получает её же: глубина вызова ведёт по цепочке назад
        function trapHook(obj, name, before) {
            const fns = [obj[name]];
            let depth = 0;
            const wrapped = function() {
                const i = fns.length - 1 - depth;
                if (i < 0 || typeof fns[i] !== 'function') return undefined;
                if (depth === 0) { try { before.apply(this, arguments); } catch (_) {} }
                depth++;
                try { return fns[i].apply(this, arguments); } finally { depth--; }
            };
            try {
                Object.defineProperty(obj, name, { configurable: true, enumerable: true, get: () => wrapped, set: (v) => { if (v !== wrapped) fns.push(v); } });
            } catch (_) { obj[name] = wrapped; }
        }
        const hook = setInterval(() => {
            if (typeof SceneManager === 'undefined' || !SceneManager.catchException) return;
            clearInterval(hook);
            trapHook(SceneManager, 'catchException', (e) => { report('engine', e && (e.message || e.name || String(e)), '', 0, e && e.stack); announceCrash(e); });
            if (SceneManager.catchLoadError) trapHook(SceneManager, 'catchLoadError', (e) => report('load', 'Failed to load', Array.isArray(e) ? e[1] : '', 0, ''));
            if (typeof Graphics !== 'undefined' && Graphics.printLoadingError) trapHook(Graphics, 'printLoadingError', (u) => report('load', 'Failed to load', u, 0, ''));
        }, 50);
        setTimeout(() => clearInterval(hook), 20000);
    })();

    let cloudApi = null;      // облачные сейвы (setupCloudSaves)
    let gameStorage = null;   // хранилище браузера этой игры (setupGameStorage)

    // Уйти из игры — в библиотеку, на перезапуск или по «Выходу» самой игры, — но сначала
    // дать сейвам долететь до сервера: переход страницы обрывает отправку, и свежий сейв
    // остался бы только в очереди этого устройства (уйдёт, когда игру откроют здесь снова,
    // а на другом устройстве его пока не будет). Ждём не дольше 5 секунд
    let leaving = false;
    // Перед уходом — и то, что попросили другие части (setupSceneMarks: точка «Где вышли»): ждём вместе с сейвами
    const leaveHooks = [];
    function leaveGame(go) {
        if (leaving) return;
        leaving = true;
        const sent = Promise.all([cloudApi ? cloudApi.flush() : Promise.resolve(), ...leaveHooks.map((f) => Promise.resolve().then(f).catch(() => {}))]);
        Promise.race([sent, new Promise(r => setTimeout(r, 5000))]).then(go, go);
    }
    // Игра на своём адресе открыта в рамке библиотеки (routes/play.js, frontend GameFrame): уход —
    // сообщение библиотеке, она закроет рамку. Открыта сама по себе — переходим по адресу библиотеки
    // из ?lib=, а по-старому (игра на адресе библиотеки) — на её главную
    const FRAMED = window.parent !== window;
    const LIBRARY_URL = (() => {
        try {
            const v = new URLSearchParams(location.search).get('lib') || '';
            return /^https?:\/\/[^\s"'<>]+$/.test(v) ? v : '/';
        } catch (_) { return '/'; }
    })();
    const toLibrary = () => leaveGame(() => {
        if (FRAMED) window.parent.postMessage({ type: 'rpg:leave' }, '*');
        else window.location.href = LIBRARY_URL;
    });
    // Библиотека просит уйти (кнопка «Назад» браузера): сначала дать сейвам долететь. «Назад» (why: 'back') при открытой
    // перемотке, меню ⚙ или панели снимает один слой и остаётся в игре — рамка снимает свой таймер ухода (rpg:stay); раньше
    // «назад» на телефоне уводил из игры вместе с открытой панелью. Передача игры на другое устройство (why: 'handoff') и старая
    // рамка без why — уход, как раньше
    function closeLayer() { return closeUpper() || !!(window.__rpgPanel && window.__rpgPanel.back()) || shutLog(); }
    let shutLog = () => false;   // журнал подтормаживаний (setupSpikeDiagnostics) — ниже всех панелей
    // То, что лежит поверх панелей места П. uppers — подпись к моменту и справка по коду: функция закрывает своё и отвечает true
    const uppers = [];
    function closeUpper() {
        if (cleanView) { setClean(false); return true; }
        if (uppers.some((shut) => shut())) return true;
        if (window.__rpgRewindShut && window.__rpgRewindShut()) return true;
        const menu = document.getElementById('_sys_panel');
        if (!menu || !menu.classList.contains('_open')) return false;
        closeMenu();
        return true;
    }
    window.addEventListener('message', (e) => {
        if (!(e.source === window.parent && e.data && e.data.type === 'rpg:leave-request')) return;
        if (e.data.why === 'back' && !leaving && closeLayer()) {
            try { window.parent.postMessage({ type: 'rpg:stay' }, '*'); } catch (err) { /* без рамки */ }
            return;
        }
        toLibrary();
    });
    // Панель «Играть вместе» рисует рамка поверх игры, а клавиатура остаётся здесь: пока панель на виду (rpg:tg-panel), Escape
    // снимает её шаг или сворачивает её (рамка тогда скажет on: false), а не открывает меню игры. Слушатель — раньше движка и наших
    // панелей: она лежит поверх них. Нажатия гостя и экранных кнопок (isTrusted нет) — игре, как всегда; автоповтор удержанной клавиши
    // после закрытия — никому
    let tgPanel = false, tgEsc = false;
    window.addEventListener('message', (e) => { if (e.source === window.parent && e.data && e.data.type === 'rpg:tg-panel') tgPanel = !!e.data.on; });
    window.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape' || !e.isTrusted) return;
        if (!e.repeat) tgEsc = tgPanel;
        if (!tgEsc) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.repeat) return;
        window.parent.postMessage({ type: 'rpg:tg-close' }, '*');
    }, true);

    // «Выход» из самой игры — команда на титуле или в меню у многих игр (плагины
    // зовут SceneManager.exit или terminate). Движок закрыл бы окно NW.js, а вкладку браузера
    // закрыть нельзя — оставался чёрный экран. Теперь выход — обратно в библиотеку
    function setupGameExit() {
        const timer = setInterval(() => {
            if (typeof SceneManager === 'undefined' || !SceneManager.terminate) return;
            clearInterval(timer);
            SceneManager.terminate = toLibrary;
        }, 50);
        setTimeout(() => clearInterval(timer), 15000);
    }

    function applyConsoleFixes() {
        function applyCanvasReadFrequently(proto) {
            if (!proto || !proto.getContext) return;
            var originalGetContext = proto.getContext;
            proto.getContext = function(type, attributes) {
                if (type === '2d') {
                    var newAttributes = Object.assign({}, attributes || {});
                    newAttributes.willReadFrequently = true;
                    return originalGetContext.call(this, type, newAttributes);
                }
                return originalGetContext.call(this, type, attributes);
            };
        }
        applyCanvasReadFrequently(HTMLCanvasElement.prototype);
        if (typeof OffscreenCanvas !== 'undefined') applyCanvasReadFrequently(OffscreenCanvas.prototype);

        var orgSetTextAlign = Object.getOwnPropertyDescriptor(CanvasRenderingContext2D.prototype, 'textAlign');
        if (orgSetTextAlign && orgSetTextAlign.set) {
            Object.defineProperty(CanvasRenderingContext2D.prototype, 'textAlign', {
                set: function(value) {
                    var safeValue = (value === 'undefined' || !value) ? 'left' : String(value).toLowerCase();
                    orgSetTextAlign.set.call(this, safeValue);
                }
            });
        }

        var orgWarn = console.warn;
        console.warn = function() {
            if (arguments[0] && typeof arguments[0] === 'string') {
                if (arguments[0].indexOf('Unsupported skeleton data') > -1) return;
            }
            orgWarn.apply(console, arguments);
        };
        // ====================================================================
        // ФИКС КРАША СНИМКОВ ЭКРАНА (getImageData non-finite / type 'long')
        // ====================================================================
        var origGetImageData = CanvasRenderingContext2D.prototype.getImageData;
        CanvasRenderingContext2D.prototype.getImageData = function(sx, sy, sw, sh) {
            // Строгая проверка: если это Бесконечность (Infinity) или NaN -> превращаем в 0
            var x = (isFinite(sx) && !isNaN(sx)) ? Math.round(sx) : 0;
            var y = (isFinite(sy) && !isNaN(sy)) ? Math.round(sy) : 0;
            var w = (isFinite(sw) && !isNaN(sw)) ? Math.round(sw) : 1;
            var h = (isFinite(sh) && !isNaN(sh)) ? Math.round(sh) : 1;
            
            // Canvas ненавидит нулевую ширину или высоту
            if (w === 0) w = 1;
            if (h === 0) h = 1;

            try {
                // Пытаемся сделать снимок с отфильтрованными координатами
                return origGetImageData.call(this, x, y, w, h);
            } catch (e) {
                // Если Canvas всё равно недоволен, отдаем пустой прозрачный квадрат
                console.warn('[RPG Fixes] 🛡️ Перехвачен краш getImageData:', e.message);
                return this.createImageData(Math.abs(w) || 1, Math.abs(h) || 1);
            }
        };
    }

    function applyCoreEnginePatches() {
        const pmTimer = setInterval(() => {
            if (window.PluginManager && typeof PluginManager.setup === 'function' && !window.__pmHooked) {
                window.__pmHooked = true;
                
                // 🛑 Глушим плагин AudioStreaming еще до его запуска!
                if (!PluginManager._parameters) PluginManager._parameters = {};
                PluginManager._parameters['audiostreaming'] = { mode: "00" };

                const origSetup = PluginManager.setup;
                PluginManager.setup = function(plugins) {
                    if (Array.isArray(plugins)) {
                        plugins = plugins.filter(p => !['EliMZ_MobileControls', 'ToggleSaveDirectory', 'Mobile', 'AudioStreaming'].includes(p.name));
                    }
                    origSetup.call(this, plugins);
                };
                clearInterval(pmTimer);
            }
        }, 10);
        // Не игра RPG Maker (или сломанная) — не опрашиваем вечно
        setTimeout(() => clearInterval(pmTimer), 30000);
    }

    function setupBrowserStubs() {
        if (typeof window.Logger === 'undefined') {
            const dummyLog = function() {};
            window.Logger = {
                createDefaultLogger: function() { return { info: dummyLog, warn: dummyLog, error: dummyLog, debug: dummyLog, fatal: dummyLog, trace: dummyLog }; },
                default: { createDefaultLogger: function() { return { info: dummyLog, warn: dummyLog, error: dummyLog, debug: dummyLog, fatal: dummyLog, trace: dummyLog }; } }
            };
        }
        
        window.__import_meta = { url: location.href, env: {} };

        // Модуль path из Node — как в NW.js (пути через «/»). Плагины зовут не только join и dirname:
        // DKTools после выбора языка берёт path.parse и path.sep, и без них игра вставала на ошибке
        // «this.path.parse is not a function» (Moonlit Library)
        const nodePath = (() => {
            const clean = (p) => String(p == null ? '' : p).replace(/\\/g, '/');
            const normalize = (p) => {
                p = clean(p);
                // Пустой путь — пустая строка, как в прежней замене (Node вернул бы «.»)
                if (!p) return '';
                const abs = p.startsWith('/');
                const trail = p.endsWith('/');
                const out = [];
                for (const part of p.split('/')) {
                    if (!part || part === '.') continue;
                    if (part === '..') { if (out.length && out[out.length - 1] !== '..') out.pop(); else if (!abs) out.push('..'); }
                    else out.push(part);
                }
                const joined = (abs ? '/' : '') + out.join('/');
                return (joined || (abs ? '/' : '.')) + (trail && out.length ? '/' : '');
            };
            const basename = (p, ext) => {
                const b = clean(p).replace(/\/+$/, '').split('/').pop() || '';
                return ext && b.endsWith(ext) && b !== ext ? b.slice(0, -ext.length) : b;
            };
            const extname = (p) => { const b = basename(p); const i = b.lastIndexOf('.'); return i > 0 ? b.slice(i) : ''; };
            const dirname = (p) => {
                const s = clean(p).replace(/\/+$/, '');
                const i = s.lastIndexOf('/');
                return i < 0 ? '.' : i === 0 ? '/' : s.slice(0, i);
            };
            const isAbsolute = (p) => clean(p).startsWith('/');
            const join = (...a) => normalize(a.filter((x) => x !== '' && x != null).map(clean).join('/'));
            const resolve = (...a) => {
                let r = '';
                for (let i = a.length - 1; i >= 0 && !isAbsolute(r); i--) if (a[i]) r = r ? `${clean(a[i])}/${r}` : clean(a[i]);
                if (!isAbsolute(r)) r = `${dirname(location.pathname)}/${r}`;
                return normalize(r).replace(/(.)\/$/, '$1');
            };
            const relative = (from, to) => {
                const f = resolve(from).split('/').filter(Boolean);
                const t = resolve(to).split('/').filter(Boolean);
                let i = 0;
                while (i < f.length && i < t.length && f[i] === t[i]) i++;
                return [...f.slice(i).map(() => '..'), ...t.slice(i)].join('/');
            };
            const parse = (p) => {
                const s = clean(p);
                const root = s.startsWith('/') ? '/' : '';
                const base = basename(s);
                const ext = extname(s);
                let dir = dirname(s);
                if (dir === '.' && !s.includes('/')) dir = '';
                return { root, dir, base, ext, name: ext ? base.slice(0, -ext.length) : base };
            };
            const format = (o) => {
                const dir = o.dir || o.root || '';
                const base = o.base || `${o.name || ''}${o.ext || ''}`;
                return dir ? (dir.endsWith('/') ? dir + base : `${dir}/${base}`) : base;
            };
            const api = { sep: '/', delimiter: ':', normalize, join, resolve, relative, dirname, basename, extname, isAbsolute, parse, format, toNamespacedPath: (p) => p };
            api.posix = api;
            api.win32 = api;
            return api;
        })();

        if (typeof require === 'undefined') {
            // Кэш для fs: файлы игры во время игры не меняются, повторно не спрашиваем
            const fsCache = new Map();
            const later2 = (cb, ...args) => { if (typeof cb === 'function') setTimeout(() => cb(...args), 0); };
            const lastFn2 = (args) => [...args].reverse().find((a) => typeof a === 'function');
            window.require = function (m) {
                if (m === 'path') return nodePath;
                if (m === 'util') return {
                    promisify: function(fn) { 
                        return function(...args) { 
                            return new Promise((resolve, reject) => { 
                                fn(...args, (err, res) => err ? reject(err) : resolve(res)); 
                            }); 
                        }; 
                    }
                };
                if (m === 'fs') {
                    // Читаем файлы игры с сервера синхронным запросом — так же синхронно, как fs.*Sync
                    // в NW.js. Относительный путь считается от папки игры (адреса страницы).
                    // Нужно плагинам, которые читают свои файлы через fs (Hendrix_Localization: game_messages.csv).
                    const fetchSync = (p, method) => {
                        const key = method + ' ' + p;
                        if (fsCache.has(key)) return fsCache.get(key);
                        let result = { status: 0, text: '' };
                        try {
                            const xhr = new XMLHttpRequest();
                            xhr.open(method, String(p).replace(/\\/g, '/'), false);
                            xhr.overrideMimeType('text/plain; charset=utf-8');
                            xhr.send();
                            result = { status: xhr.status, text: xhr.responseText };
                        } catch (e) {}
                        fsCache.set(key, result);
                        return result;
                    };
                    // Файлы, которые игра пишет сама, — в браузере. Папка save/: плагины вроде
                    // TS_CommonSave (комната воспоминаний Clockwork Vale и Tidecaller) пишут туда свои
                    // файлы, а раньше запись уходила в никуда. И небольшие файлы прямо в папке игры:
                    // lng.txt с выбранным языком и saveHollow.txt у Hollow Spire. Файл хранится
                    // как ключ игры (setupGameStorage): в её хранилище и в облаке
                    const gameDir = mockPath.replace(/[^/]*$/, '');
                    const saveName = (p) => { const x = /(?:^|\/)save\/(.*)$/i.exec(String(p).replace(/\\/g, '/')); return x ? x[1] : null; };
                    const fileKey = (name) => 'FILE save:' + name;
                    const pathKey = (p) => {
                        const name = saveName(p);
                        if (name !== null) return name ? fileKey(name) : null;
                        let rel = String(p).replace(/\\/g, '/');
                        if (rel.startsWith(gameDir)) rel = rel.slice(gameDir.length);
                        rel = rel.replace(/^(?:\.\/)+/, '').replace(/^\/+/, '');
                        return rel && !rel.includes('..') && !/^[a-z]+:/i.test(rel) ? 'FILE path:' + rel : null;
                    };
                    const saved = (p) => { const k = pathKey(p); return k && gameStorage ? gameStorage.get(k) : null; };
                    // Большое (снимки экрана base64) не храним: хранилище и облако — для сейвов
                    const MAX_FILE = 512 * 1024;
                    // Файла нет: Node бросает ENOENT, и игры для NW.js на это рассчитывают — ловят и берут
                    // значение по умолчанию. Раньше здесь возвращалось '[]', и Hollow Spire читала
                    // язык «[]» из отсутствующего lng.txt и искала данные в data_[]/ — зависала на загрузке.
                    // Пустой список остаётся только для .json: на него рассчитывают старые плагины
                    const missing = (p) => {
                        if (/\.json$/i.test(String(p))) return '[]';
                        const e = new Error("ENOENT: no such file or directory, open '" + p + "'");
                        e.code = 'ENOENT'; e.errno = -2; e.syscall = 'open'; e.path = String(p);
                        throw e;
                    };
                    // Файлы настроек, которых в архиве нет, а игра читает их без проверки. Игры Dawn Lake
                    // (Hollow Spire) в rpg_managers.js читают язык из lng.txt — без файла падают ещё
                    // до титула. «jp» — данные из data/, другой язык — из data_<язык>/. Язык по умолчанию —
                    // английский, если у игры есть data_en, иначе японский, как в самой игре. Включён наш перевод —
                    // японский: перевод сделан из data/ и подставляется только туда (routes/play.js), а с data_en/
                    // его не видно. Сменят язык в меню — игра запишет lng.txt, и запомнится он
                    const DEFAULT_FILES = {
                        'lng.txt': () => (!(window.__RPG && window.__RPG.tl) && fetchSync('data_en/System.json', 'HEAD').status === 200 ? 'en' : 'jp'),
                    };
                    const fallback = (p) => {
                        const k = pathKey(p);
                        const make = k && DEFAULT_FILES[k.replace(/^FILE path:/, '')];
                        return make ? make() : missing(p);
                    };
                    const later = (cb, ...args) => { if (typeof cb === 'function') setTimeout(() => cb(...args), 0); };
                    const lastFn = (args) => [...args].reverse().find((a) => typeof a === 'function');
                    const fs = {
                        readFileSync: p => { const v = saved(p); if (v !== null) return v; const r = fetchSync(p, 'GET'); return r.status === 200 ? r.text : fallback(p); },
                        existsSync: p => { if (saveName(p) === '' || saved(p) !== null) return true; return fetchSync(p, 'HEAD').status === 200; },
                        writeFileSync: (p, data) => { const k = pathKey(p); const text = String(data ?? ''); if (k && gameStorage && text.length <= MAX_FILE) gameStorage.set(k, text); },
                        appendFileSync: (p, data) => { let before = ''; try { before = fs.readFileSync(p); } catch (e) {} fs.writeFileSync(p, before + String(data ?? '')); },
                        unlinkSync: p => { const k = pathKey(p); if (k && gameStorage) gameStorage.remove(k); },
                        readdirSync: p => {
                            const dir = saveName(String(p).replace(/[\\/]*$/, '/'));
                            if (dir === null || !gameStorage) return [];
                            return gameStorage.list(fileKey(dir)).map(k => k.slice(fileKey(dir).length)).filter(n => n && !n.includes('/'));
                        },
                        mkdirSync: () => {},
                        statSync: () => ({ isDirectory: () => false, isFile: () => true, size: 0, mtime: new Date() }),
                        // Поток записи: «saveHollow.txt» Hollow Spire пишет так. Пишем сразу при каждом
                        // куске — до end() игра может и не дойти
                        createWriteStream: (p) => {
                            let text = '';
                            const stream = {
                                write: (chunk, ...rest) => { text += String(chunk ?? ''); fs.writeFileSync(p, text); later(lastFn(rest)); return true; },
                                end: (chunk, ...rest) => { if (chunk != null && typeof chunk !== 'function') stream.write(chunk); else fs.writeFileSync(p, text); later(lastFn([chunk, ...rest])); },
                                on: () => stream, once: () => stream, close: () => {}, destroy: () => {},
                            };
                            return stream;
                        },
                    };
                    // Те же действия с обратным вызовом (fs.readFile, fs.writeFile…): ответ — следующим тиком
                    const async = (fn) => (p, ...args) => {
                        const cb = lastFn(args);
                        try { later(cb, null, fn(p, ...args.filter((a) => typeof a !== 'function'))); } catch (e) { later(cb, e); }
                    };
                    Object.assign(fs, {
                        readFile: async(fs.readFileSync), writeFile: async(fs.writeFileSync), appendFile: async(fs.appendFileSync),
                        unlink: async(fs.unlinkSync), mkdir: async(fs.mkdirSync), readdir: async(fs.readdirSync), stat: async(fs.statSync),
                        exists: (p, cb) => later(cb, fs.existsSync(p)),
                    });
                    return fs;
                }
                // Запустить программу или открыть папку браузер не может: отвечаем «не вышло», а не падаем
                if (m === 'child_process') return {
                    exec: (...args) => { later2(lastFn2(args), new Error('child_process is not available in the browser')); return { on() {}, stdout: { on() {} }, stderr: { on() {} } }; },
                    execSync: () => '',
                    spawn: () => ({ on() {}, stdout: { on() {} }, stderr: { on() {} }, kill() {} }),
                };
                if (m === 'nw.gui' || m === 'nw') return { 
                    Window: { get: () => ({ on() {}, maximize() {}, restore() {}, removeAllListeners() {}, close() {} }) }, 
                    App: { quit() { toLibrary(); }, argv: [], manifest: {} }, 
                    Screen: { Init() {}, on() {} }, 
                    Shell: { openExternal: url => window.open(url, '_blank') } 
                };
                if (m.includes('greenworks')) return {
                    initAPI: () => false, isSteamRunning: () => false, getAppId: () => 0,
                    getSteamId: () => ({ accountId: 0, screenName: 'Player' }), activateAchievement: () => {}, on: () => {}
                };
                return {};
            };
            window.nw = window.require('nw');
        }
    }

    function fixDevicePixelRatio() {
        const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
        if (!isIOS) return;
        const TARGET = 1;
        // Настоящую плотность запоминаем до подмены: по ней масштабирование решает,
        // чёткими пикселями рисовать картинку или со сглаживанием (см. applyScale)
        window.__realDevicePixelRatio = window.devicePixelRatio;
        try { Object.defineProperty(window, 'devicePixelRatio', { get: () => TARGET, configurable: true }); } catch(e) {}
        const pixi_t = setInterval(() => {
            if (typeof PIXI === 'undefined') return;
            clearInterval(pixi_t);
            const gfx_t = setInterval(() => {
                if (typeof Graphics === 'undefined') return;
                const r = (Graphics._app && Graphics._app.renderer) || Graphics._renderer;
                if (!r) return;
                clearInterval(gfx_t);
                if (r.resolution === TARGET) return; 
                const logW = r.width  / r.resolution; const logH = r.height / r.resolution; r.resolution = TARGET;
                try { r.resize(logW, logH); } catch(e) {}
                try { if (r.plugins && r.plugins.interaction) r.plugins.interaction.resolution = TARGET; } catch(e) {}
            }, 100);
            setTimeout(() => clearInterval(gfx_t), 15000);
        }, 50);
        setTimeout(() => clearInterval(pixi_t), 15000);
    }

    // ============================================================================
    // МЕСТО П — панель рядом с игрой: карточка «Кто есть кто», «Подсказки» с «Куда идти», чит-меню и, на телефоне, «Играть вместе»
    // ============================================================================
    // Все они встают в одно место, одной ширины и по очереди, а игра уменьшается под панель (__rpgReserve) и под ней не лежит.
    // Высота окна больше ширины — шторка снизу, иначе полоса справа во всю высоту: 440 px, на низком экране (телефон лёжа) — 320 и
    // поле под вырез внутри полосы. Ширина одна на все панели: при смене панели игра не прыгает. Пока открыта полоса, ⚙, ⌨ и пульт
    // спрятаны: угол занят, а кнопки пульта легли бы на картинку. Со шторкой ⚙ на месте, пульт под ней. Шаги (карточка из
    // «Подсказок», список людей, чит-меню из строки числа) встают поверх: прежняя панель прячется, а не закрывается; «‹», Escape и
    // «назад» возвращают её, × закрывает всё. Раньше каждая стояла по-своему: чит-меню справа на 480 px, «Подсказки» поверх правой
    // трети игры, карточка по центру над репликой — и могли лечь друг на друга
    const PANEL_W = 440;
    const PANEL_W_LOW = 320;
    // То же правило, что у @media (orientation: portrait) в стилях панелей: высота не меньше ширины
    const panelSheet = () => (window.matchMedia ? window.matchMedia('(orientation: portrait)').matches : window.innerHeight >= window.innerWidth);
    const panelWidth = () => (window.innerHeight < 500 ? PANEL_W_LOW : PANEL_W);
    function setupPanelPlace() {
        if (window.__rpgPanel) return;
        // Снизу вверх; на экране только верхняя. Запись: { owner, label, slot, h, leave, hide, show, over } — leave закрывает своё и
        // место не трогает (его снимает замок), hide/show — когда поверх встал шаг и когда он ушёл. over() — панель лежит поверх
        // картинки и места не просит («Рядом» на компьютере, шары и фразы на телефоне лёжа, окно передачи): «назад» и Escape снимают и
        // её. slot — узел или функция: у «Рядом» он есть не при всяком виде. corner() — сколько точек справа такая панель всё же занимает
        // в углу под ⚙: места у картинки она не просит, а «Играть вместе» рамки стоит в том же углу
        const stack = [];
        const top = () => stack[stack.length - 1] || null;
        // Шторка одной высоты на всё открытие: по самому высокому шагу, иначе игра прыгала бы при каждом шаге
        let tallest = 0;
        let sent = '';
        // Шторка с клавиатурой телефона занимает весь видимый экран (cover), хотя её высота для игры прежняя
        let covered = false;
        const style = document.createElement('style');
        style.textContent = `
            ._rpg_place { position: fixed; z-index: 2147483610; top: 0; right: 0; bottom: 0; box-sizing: border-box; width: calc(var(--rpg-pw, ${PANEL_W}px) + env(safe-area-inset-right));
                padding-right: env(safe-area-inset-right); display: flex; flex-direction: column; background: var(--mk-bg-card); border-left: 1px solid var(--mk-line-window);
                color: var(--mk-text); font: 400 14px/1.45 var(--mk-font); letter-spacing: 0; }
            ._rpg_place * { box-sizing: border-box; }
            @media (orientation: portrait) {
                ._rpg_place { top: auto; left: 0; width: auto; padding-right: 0; padding-bottom: env(safe-area-inset-bottom); border-left: 0; border-top: 1px solid var(--mk-line-window);
                    border-radius: var(--mk-radius-lg) var(--mk-radius-lg) 0 0; min-height: var(--rpg-ph, 0px); max-height: calc(100dvh - max(12px, env(safe-area-inset-top)) - 48px); }
            }
            /* Плашка после P при открытой панели — первой строкой под шапкой: сдвигает содержимое, ничего не закрывает */
            ._rpg_slot:empty { display: none; }
            ._rpg_slot { flex: none; padding: 8px 12px 0; }
            html._rpg_pstrip #_sys_menu_container, html._rpg_pstrip #_mob_ctrl, html._rpg_psheet #_mob_ctrl { visibility: hidden !important; }
            /* Шторка во весь экран: ⚙ и ряд рядом с ней лежали бы на крестике панели, и вместо «закрыть» открывалось меню. Просьба о
               передаче остаётся: на ответ полминуты */
            html._rpg_pfull #_sys_menu_container { visibility: hidden !important; }
        `;
        (document.head || document.documentElement).appendChild(style);
        function apply() {
            const html = document.documentElement;
            const on = stack.length > 0 && !(top().over && top().over());
            const sheet = on && panelSheet();
            if (!on) tallest = 0;
            // Полоса заняла угол ⚙: меню, открытое над шторкой до поворота телефона, под ней не видно, а игру оно так и держало бы. Станет
            // ли полосой «Играть вместе», решает рамка (на планшете — окном), и закрывает его setupTogether
            const own = on && top().owner === 'together';
            if (on && !sheet && !own) closeMenu();
            html.classList.toggle('_rpg_pstrip', on && !sheet);
            html.classList.toggle('_rpg_psheet', sheet);
            html.style.setProperty('--rpg-pw', `${panelWidth()}px`);
            const t = top();
            // Шторку потянули во весь экран (h 0) — игру не трогаем: её всё равно не видно
            const full = sheet && t && t.h === 0;
            // До проверки ниже: место у игры то же, что без панели, а ⚙ под шторкой уже надо спрятать (или вернуть)
            if (!on) covered = false;
            const whole = !!full || (sheet && covered);
            html.classList.toggle('_rpg_pfull', whole);
            if (sheet && t && t.h > 0) tallest = Math.max(tallest, t.h);
            html.style.setProperty('--rpg-ph', sheet && !full ? `${tallest}px` : '0px');
            const r = !on || full ? {} : sheet ? { bottom: tallest } : { right: panelWidth() };
            // Чья панель (own), рамке важно и тогда, когда место то же: на месте «Подсказок» теперь её «Играть вместе» (setupTogether)
            const corner = !on && t && t.corner ? t.corner() : 0;
            const sig = JSON.stringify([r, own, whole, corner, !!t]);
            if (sig === sent) return;
            sent = sig;
            if (typeof window.__rpgReserve === 'function') try { window.__rpgReserve(r); } catch (e) { /* игра не готова */ }
            // Рамка библиотеки двигает «Играть вместе» в угол области игры, под шторкой во весь экран прячет, как мы — ⚙, а стук ждёт
            // числом на значке при любой панели: и окно передачи места не просит, но плашка легла бы на него (GameFrame)
            if (FRAMED) try { window.parent.postMessage({ type: 'rpg:panel', open: !!t, right: r.right || corner, bottom: r.bottom || 0, own, full: whole }, '*'); } catch (e) { /* без рамки */ }
        }
        const call = (e, name) => { try { if (e && e[name]) e[name](); } catch (err) { /* панель уже закрыта */ } };
        // Клавиатуру поднимала та, что закрывается: прежней под ней ⚙ нужна
        const pop = () => { covered = false; freeAt = performance.now(); call(stack.pop(), 'leave'); };
        // Плашка после P — в слот верхней панели или, когда панелей нет, обратно под ⚙ (setupSceneMarks)
        const follow = () => { if (typeof window.__rpgToastFollow === 'function') try { window.__rpgToastFollow(); } catch (e) { /* плашки ещё нет */ } };
        const api = {
            // Открыть панель: прежние закрываются, а шагом (step) — прячутся под ней. → { back }: подпись «‹ …» к прежней
            open(entry, { step = false } = {}) {
                // Меню ⚙ (открыли клавишей C или карточкой из библиотеки) держало бы игру под спрятанной шестерёнкой, а карточка
                // клавиш первого запуска легла бы на картинку, поднятую над шторкой. Панель рамки меню не закрывает: просит место
                // не человек, а поворот телефона, и меню поверх неё пропадало само
                if (entry.owner !== 'together') closeMenu();
                document.getElementById('_keys')?.remove();
                // Новая панель — новая высота: «Рядом» после чит-меню короче, и под картинкой оставалась бы пустота
                if (!step) { while (stack.length) pop(); tallest = 0; } else call(top(), 'hide');
                const back = step && top() ? top().label || '' : '';
                stack.push({ h: -1, ...entry });
                apply();
                follow();
                return { back };
            },
            // Шаг назад: «‹», Escape, «назад». С первого экрана — закрыть. false — закрывать нечего
            back() {
                if (!stack.length) return false;
                pop();
                call(top(), 'show');
                apply();
                follow();
                return true;
            },
            // × — всё сразу, в игру
            close() {
                if (!stack.length) return false;
                while (stack.length) pop();
                apply();
                follow();
                return true;
            },
            // Высота шторки у панели owner (px); 0 — во весь экран
            size(owner, h) {
                const e = stack.find((x) => x.owner === owner);
                if (!e) return;
                e.h = Math.max(0, Math.round(Number(h) || 0));
                apply();
            },
            // Клавиатура подняла шторку во весь видимый экран (true) или ушла: игру не трогаем, но ⚙ под шторкой прячем
            cover(on) { covered = !!on; if (stack.length) apply(); },
            top: () => (top() ? top().owner : ''),
            has: (owner) => stack.some((e) => e.owner === owner),
            // Подпись прежней панели под owner — для «‹ …» в его шапке
            backOf: (owner) => { const i = stack.findIndex((e) => e.owner === owner); return i > 0 ? stack[i - 1].label || '' : ''; },
            slot: () => { const s = top() && top().slot; return (typeof s === 'function' ? s() : s) || null; },
            sheet: () => panelSheet(),
            width: () => panelWidth(),
            // Повернули экран: полоса стала шторкой или наоборот
            refresh: () => { sent = ''; apply(); },
        };
        window.addEventListener('resize', () => { if (stack.length) apply(); });
        // Escape — верхнему: перемотка и меню ⚙ лежат поверх панели, но клавишу панели слушают раньше них, и закрывалось то, что внизу.
        // Поле подписи (в перемотке и у плашки после P) отменяет её само
        window.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape' || !stack.length || (window.__rpgPanic && window.__rpgPanic.isOn())) return;
            if ((e.target && e.target.closest && e.target.closest('#_rewind input, #_shot input')) || !closeUpper()) return;
            e.preventDefault();
            e.stopImmediatePropagation();
        }, true);
        window.__rpgPanel = api;
    }
    // Ручка шторки в месте П (телефон стоя): потянули вниз ниже 30 % экрана — закрыть (onClose); onFull есть — вверх выше 72 % во весь
    // экран, просто нажали — переключить. Как ручка чит-меню (_ch_handle): у всех шторок одно поведение
    function sheetDrag(handle, el, onClose, onFull) {
        let drag = null;
        let draggedAt = -1000;
        // Шторка после протяжки уже другой высоты, а щелчок браузер шлёт следом — в то, что теперь под пальцем: открывался
        // чужой файл или включалась метка. Поэтому догоняющий щелчок гасим, а нажатие без движения считаем по самому щелчку
        el.addEventListener('click', (e) => { if (performance.now() - draggedAt < 350) { e.stopPropagation(); e.preventDefault(); } }, true);
        if (onFull) handle.addEventListener('click', () => onFull(null));
        handle.addEventListener('pointerdown', (e) => {
            drag = { y: e.clientY, h: el.getBoundingClientRect().height, moved: false };
            try { handle.setPointerCapture(e.pointerId); } catch (err) { /* без захвата */ }
        });
        handle.addEventListener('pointermove', (e) => {
            if (!drag) return;
            const dy = e.clientY - drag.y;
            if (Math.abs(dy) > 4) drag.moved = true;
            // Вниз — шторка уезжает за пальцем; вверх — растёт (если умеет во весь экран)
            if (dy > 0) el.style.transform = `translateY(${Math.round(dy)}px)`;
            else if (onFull) el.style.height = `${Math.round(Math.min(window.innerHeight, drag.h - dy))}px`;
        });
        const drop = (e) => {
            if (!drag) return;
            const h = drag.h - (e && e.clientY !== undefined ? e.clientY - drag.y : 0);
            const moved = drag.moved;
            drag = null;
            el.style.transform = '';
            el.style.height = '';
            if (!moved) return;
            draggedAt = performance.now();
            if (h < window.innerHeight * 0.3) onClose();
            else if (onFull) onFull(h > window.innerHeight * 0.72);
        };
        handle.addEventListener('pointerup', drop);
        handle.addEventListener('pointercancel', () => { drag = null; el.style.transform = ''; el.style.height = ''; });
    }

    function setupModernViewport() {
        let meta = document.querySelector('meta[name="viewport"]');
        if (!meta) { meta = document.createElement('meta'); meta.name = 'viewport'; document.head.appendChild(meta); }
        meta.content = 'width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover';

        const style = document.createElement('style');
        style.textContent = `
            html, body { margin:0!important; padding:0!important; width:100vw!important; height:100dvh!important; background:#000!important; overflow:hidden!important; touch-action:none!important; overscroll-behavior: none; -webkit-text-size-adjust: none; }
            #GameCanvas, canvas { display:block!important; position:absolute!important; top:50%!important; left:50%!important; transform-origin:center center!important; margin:0!important; padding:0!important; will-change: transform; -webkit-touch-callout: none; -webkit-user-select: none; user-select: none; }
        `;
        document.head.appendChild(style);

        let isStretched = !!gameSettings.get('stretch'); let targetCanvas = null;
        window.__toggleRpgStretch = () => { isStretched = !isStretched; gameSettings.set('stretch', isStretched); forceScaleUpdate(); };
        window.__rpgIsStretched = () => isStretched;

        // Сглаживание при растягивании. Раньше картинка всегда растягивалась без него
        // (image-rendering: pixelated), и при дробном увеличении — 1,5 на экране 1080p —
        // каждый второй пиксель игры становился двойным: буквы разной толщины, края
        // лесенкой. Теперь «auto»: чёткие пиксели, только когда увеличение целое
        // (×2, ×3 — там они ровные), иначе плавно. «off» — всегда чёткие, как раньше.
        // Выбор общий для всех игр: они открываются с одного адреса
        const SMOOTH_KEY = 'rpgfix_smoothing';
        let smoothMode = 'auto';
        try { if (localStorage.getItem(SMOOTH_KEY) === 'off') smoothMode = 'off'; } catch(e) {}
        window.__rpgSmoothing = () => smoothMode;
        window.__toggleRpgSmoothing = () => {
            smoothMode = smoothMode === 'auto' ? 'off' : 'auto';
            try { localStorage.setItem(SMOOTH_KEY, smoothMode); } catch(e) {}
            forceScaleUpdate();
            return smoothMode;
        };

        // Вырез, «островок» и скруглённые углы iPhone. Страница растянута на весь экран
        // (viewport-fit=cover), и раньше картинка игры считалась по всему экрану: растянутая,
        // она уходила под вырез — на iPhone 13 лёжа по 47 px с каждой стороны. Теперь игра
        // встаёт в безопасную зону. Снизу отступ не берём: там только тонкая полоска «домой»,
        // а игра на телефоне лёжа из-за неё стала бы мельче
        const safeProbe = document.createElement('div');
        safeProbe.id = '_safe_area_probe';
        safeProbe.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) 0 env(safe-area-inset-left);';
        document.documentElement.appendChild(safeProbe);
        function safeInsets() {
            const cs = getComputedStyle(safeProbe);
            return { left: parseFloat(cs.paddingLeft) || 0, right: parseFloat(cs.paddingRight) || 0, top: parseFloat(cs.paddingTop) || 0 };
        }

        // Где сейчас холст: сдвиг и масштаб. Нужно, чтобы поставить поверх него видео
        const placed = { left: 0, top: 0, sx: 1, sy: 1 };

        // Полосы справа и снизу, которые заняла наша панель (чит-меню: на компьютере справа, на телефоне снизу, px CSS): игра
        // считает свой размер от остальной площади и становится меньше, а не уходит под панель. Сцену это не перезагружает:
        // меняется только масштаб холста и Graphics._realScale. {} — всё как было
        const reserve = { right: 0, bottom: 0 };
        window.__rpgReserve = (r) => {
            const num = (v) => (Number.isFinite(+v) && +v > 0 ? Math.round(+v) : 0);
            reserve.right = num(r && r.right);
            reserve.bottom = num(r && r.bottom);
            applyScale();
            forceScaleUpdate();
        };

        // Телефон стоя, экран невысокий (браузер с полосами): по центру картинка заходит на «момент» и «перемотку» (setupTouchControls), а с
        // ними и весь пульт считается лежащим на ней. Встаёт выше: низ — над этим рядом, но верх — не выше ряда ⚙
        function padLift(areaTop, room, ph, safeTop) {
            const b = window.innerHeight > window.innerWidth && !isStretched && document.getElementById('_btn_moment');
            const row = b && b.offsetWidth ? b.getBoundingClientRect().top - 8 - ph - areaTop : room;
            return Math.min(room, Math.max(row, Math.max(12, safeTop) + 48 - areaTop));
        }
        // Где и в каком масштабе встаёт картинка игры размером w×h в нынешнем окне
        function fit(w, h) {
            const safe = safeInsets();
            // Шторка снизу (место П, телефон стоя): игра — к верху, под ⚙, а не по центру остатка; меньше становится, только
            // если иначе не помещается. Без шторки — по центру, как всегда
            const areaTop = reserve.bottom ? Math.max(12, safe.top) + 48 : safe.top;
            const areaW = window.innerWidth - safe.left - safe.right - reserve.right, areaH = window.innerHeight - areaTop - reserve.bottom;
            let sx = areaW / w, sy = areaH / h;
            if (!isStretched) sx = sy = Math.min(sx, sy);
            // Считаем в настоящих пикселях экрана: на iPhone и ноутбуке с масштабом 125%
            // один пиксель CSS — это 3 и 1,25 физических. На iPhone devicePixelRatio
            // подменён на 1 (fixDevicePixelRatio), поэтому берём сохранённый
            const dpr = window.__realDevicePixelRatio || window.devicePixelRatio || 1;
            // По центру, но с точностью до пикселя экрана: при центровке через 50% холст
            // на нечётной ширине окна вставал на полпикселя, и даже при ×2 пиксели выходили неровными
            const left = Math.round((safe.left + (areaW - w * sx) / 2) * dpr) / dpr;
            const top = Math.round((areaTop + (reserve.bottom ? 0 : padLift(areaTop, (areaH - h * sy) / 2, h * sy, safe.top))) * dpr) / dpr;
            // Середина и ширина области игры — для столбика сообщений (С): он встаёт по центру игры, а не всего окна
            const area = `${Math.round(safe.left + areaW / 2)}|${Math.round(areaW)}`;
            if (area !== fit.area && typeof document !== 'undefined') {
                fit.area = area;
                const [cx, aw] = area.split('|');
                document.documentElement.style.setProperty('--rpg-cx', `${cx}px`);
                document.documentElement.style.setProperty('--rpg-aw', `${aw}px`);
            }
            return { sx, sy, left, top, dpr };
        }

        const resizeObserver = new ResizeObserver(() => { if (targetCanvas) requestAnimationFrame(applyScale); });
        function applyScale() {
            if (!targetCanvas || !targetCanvas.width) return;
            const w = targetCanvas.width, h = targetCanvas.height;
            const { sx: scaleX, sy: scaleY, left, top, dpr } = fit(w, h);
            const whole = (v) => v >= 1 && Math.abs(v - Math.round(v)) < 0.01;
            const crisp = smoothMode === 'off' || (whole(scaleX * dpr) && whole(scaleY * dpr));
            // Второй холст движка MV (на нём «Now Loading…» при долгой загрузке) — туда же,
            // где картинка игры. Раньше он стоял левым верхним углом в центре окна: надпись
            // уходила в правый нижний угол, за край экрана
            // Щипок двумя пальцами (setupTwoFingers): картинка крупнее вокруг точки между пальцами. Края увеличенной
            // картинки не заходят внутрь прежней — пустого поля вокруг не бывает; ниже 1× не сжимаем. Холст растёт
            // сам, а движок про это не знает: касания он считает по getBoundingClientRect (pageToCanvasX ниже)
            const zv = window.__rpgView;
            if (zv && zv.z > 1) {
                const tx = Math.min(Math.max(zv.tx, (left + w * scaleX) * (1 - zv.z)), left * (1 - zv.z));
                const ty = Math.min(Math.max(zv.ty, (top + h * scaleY) * (1 - zv.z)), top * (1 - zv.z));
                zv.tx = tx; zv.ty = ty;
            }
            const zoomed = !!(zv && zv.z > 1);
            const canvases = [targetCanvas];
            const upper = typeof Graphics !== 'undefined' && Graphics._upperCanvas;
            if (upper && upper !== targetCanvas && upper.style) canvases.push(upper);
            for (const c of canvases) {
                c.style.setProperty('width', w + 'px', 'important');
                c.style.setProperty('height', h + 'px', 'important');
                c.style.setProperty('image-rendering', crisp ? 'pixelated' : 'auto', 'important');
                c.style.setProperty('left', '0px', 'important');
                c.style.setProperty('top', '0px', 'important');
                c.style.setProperty('transform-origin', '0 0', 'important');
                c.style.setProperty('transform', `${zoomed ? `translate(${zv.tx}px, ${zv.ty}px) scale(${zv.z}) ` : ''}translate(${left}px, ${top}px) scale(${scaleX}, ${scaleY})`, 'important');
            }
            // Видео ставится по тем же числам, что холст, — с щипком оно растёт вместе с картинкой
            Object.assign(placed, { left: zoomed ? left * zv.z + zv.tx : left, top: zoomed ? top * zv.z + zv.ty : top, sx: scaleX * (zoomed ? zv.z : 1), sy: scaleY * (zoomed ? zv.z : 1) });
            syncEngineScale(Math.min(scaleX, scaleY));
            placeVideo();
        }
        function forceScaleUpdate() { if (targetCanvas) requestAnimationFrame(applyScale); }
        window.__rpgRefit = applyScale;

        // Масштаб у движка — тот, с которым картинка на самом деле на экране. Раньше движок
        // считал свой: на компьютере 1, в MZ на телефоне на 10% меньше, с плагином YEP —
        // округлённый. А игры и плагины по нему ставят поверх картинки свои поля и кнопки:
        // поле ввода имени в Moonlit Library уходило за край экрана
        function syncEngineScale(s) {
            if (typeof Graphics === 'undefined' || typeof Graphics._updateRealScale !== 'function') return;
            if (!Graphics._updateRealScale.__rpg) {
                // Меняется окно — движок пересчитывает масштаб сам; даём ему наш
                const own = Graphics._updateRealScale;
                Graphics._updateRealScale = function() {
                    own.apply(this, arguments);
                    if (this._width > 0 && this._height > 0) { const f = fit(this._width, this._height); this._realScale = Math.min(f.sx, f.sy); }
                };
                Graphics._updateRealScale.__rpg = true;
            }
            if (Graphics._realScale === s) return;
            Graphics._realScale = s;
            // Экран ошибки и видео движок ставит по масштабу — переставляем
            try { if (Graphics._errorPrinter && Graphics._updateErrorPrinter) Graphics._updateErrorPrinter(); } catch (_) {}
            try { if (Graphics._updateVideo) Graphics._updateVideo(); } catch (_) {}
        }

        // Видео движка — поверх картинки игры. Движок (и плагины вроде MovieManager) ставит
        // его по своей схеме: картинка игры по центру окна в масштабе Graphics._realScale.
        // А холст ставит rpg-fixes — со своим масштабом, растяжением и отступом от выреза.
        // Переводим положение видео из одной схемы в другую. Раньше ролик стоял мимо
        // картинки, а на телефоне — в исходном размере, срезанный краем экрана
        let watchedVideo = null;
        function placeVideo() {
            const v = (typeof Graphics !== 'undefined' && Graphics._video) || (typeof Video !== 'undefined' && Video._element);
            if (!v || !targetCanvas || !targetCanvas.width) return;
            if (watchedVideo !== v) {
                watchedVideo = v;
                // Движок и плагины двигают видео и сами — тогда пересчитываем
                new MutationObserver(placeVideo).observe(v, { attributes: true, attributeFilter: ['style', 'width', 'height'] });
                v.addEventListener('loadedmetadata', placeVideo);
            }
            const rs = (typeof Graphics !== 'undefined' && Graphics._realScale) || 1;
            const engineX = (window.innerWidth - targetCanvas.width * rs) / 2;
            const engineY = (window.innerHeight - targetCanvas.height * rs) / 2;
            let L = 0, T = 0;
            for (let e = v; e; e = e.offsetParent) { L += e.offsetLeft; T += e.offsetTop; }
            const kx = placed.sx / rs, ky = placed.sy / rs;
            const x = placed.left + (L - engineX) * kx, y = placed.top + (T - engineY) * ky;
            const t = `translate(${x - L}px, ${y - T}px) scale(${kx}, ${ky})`;
            // Сравниваем со своим прошлым значением, а не со style.transform: браузер
            // записывает его по-своему, и наблюдатель крутился бы бесконечно
            if (v.__rpgTransform !== t) {
                v.__rpgTransform = t;
                v.style.transformOrigin = '0 0';
                v.style.transform = t;
            }
        }

        const domObserver = new MutationObserver((mutations, obs) => {
            const c = document.getElementById('GameCanvas') || document.querySelector('canvas');
            if (c) {
                targetCanvas = c; resizeObserver.observe(document.body);
                // Сразу, а не к следующему кадру: плагины, которые на изменение окна
                // переставляют свои поля, должны видеть картинку уже на новом месте
                window.addEventListener('resize', () => { applyScale(); forceScaleUpdate(); });
                const canvasObserver = new MutationObserver(() => forceScaleUpdate());
                canvasObserver.observe(targetCanvas, { attributes: true, attributeFilter: ['width', 'height'] });
                const hookTimer = setInterval(() => {
                    if (typeof Graphics !== 'undefined') {
                        Graphics.pageToCanvasX = function (x) { if (!this._canvas) return 0; const rect = this._canvas.getBoundingClientRect(); return Math.round((x - rect.left) * (this._canvas.width / rect.width)); };
                        Graphics.pageToCanvasY = function (y) { if (!this._canvas) return 0; const rect = this._canvas.getBoundingClientRect(); return Math.round((y - rect.top) * (this._canvas.height / rect.height)); };
                        // Холсты ставит rpg-fixes (applyScale). Всё остальное — видео, окно ошибки —
                        // движок ставит сам, как привык. Раньше отключалось и это, и ролик
                        // оставался там, где оказался при создании
                        if (Graphics._centerElement && !Graphics._centerElement.__rpg) {
                            const center = Graphics._centerElement;
                            Graphics._centerElement = function(el) {
                                if (el && el.tagName === 'CANVAS') return;
                                return center.apply(this, arguments);
                            };
                            Graphics._centerElement.__rpg = true;
                        }
                        clearInterval(hookTimer);
                    }
                }, 100);
                setTimeout(() => clearInterval(hookTimer), 5000);
                let bootTicks = 0;
                const bootTimer = setInterval(() => { forceScaleUpdate(); if (++bootTicks > 20) clearInterval(bootTimer); }, 100);
                obs.disconnect();
            }
        });
        domObserver.observe(document.body, { childList: true, subtree: true });
        const forceModeTimer = setInterval(() => { if (typeof Utils !== 'undefined') { Utils.isNwjs = () => false; Utils.isLocal = () => false; clearInterval(forceModeTimer); } }, 50);
        setTimeout(() => clearInterval(forceModeTimer), 10000);
    }

    // Видеопамять убирает сам PIXI, как задумано в движке. Раньше здесь его уборка
    // переводилась на ручную и запускалась из changeScene — а движок зовёт его каждый кадр.
    // В MV (ядро считает мусором всё, что кадр не рисовалось) кадры анимаций на картинках
    // заново грузились в видеопамять при каждой смене: 60 загрузок вместо 3. В MZ уборка
    // не запускалась вовсе, и показанные CG копились в памяти до перезагрузки страницы
    function applyPerformanceOptimizations() {
        // ====================================================================
        // 🔥 ФИКС СНА (БЛОКИРОВКИ ЭКРАНА И СВОРАЧИВАНИЯ) 🔥
        // ====================================================================
        if (!window.__abortShieldInstalled) {
            window.__abortShieldInstalled = true;
            
            // 1. Глушим экран ошибки Ironhold Keep
            const origAddListener = window.addEventListener;
            const origRemoveListener = window.removeEventListener;
            // Обёртка на каждый слушатель одна — по ней его и снимаем. Раньше снять
            // слушатель ошибок было нельзя: removeEventListener искал исходную функцию,
            // а на окне висела обёртка
            const safeListeners = new WeakMap();
            window.addEventListener = function(type, listener, options) {
                if ((type === 'unhandledrejection' || type === 'error') && listener) {
                    let safeListener = safeListeners.get(listener);
                    if (!safeListener) {
                        safeListener = function(event) {
                            // «ResizeObserver loop…» — предупреждение браузера (Safari, Chrome на iPhone), а не ошибка кода: приходит
                            // событием error без самой ошибки. Движок MV/MZ (SceneManager.onError) на нём останавливал игру
                            if (event && !event.error && /^ResizeObserver loop/i.test(String(event.message || ''))) return;
                            const err = event.reason || event.error || event;
                            if (err && (err.name === 'AbortError' || (err.message && err.message.toLowerCase().includes('aborted')))) {
                                event.preventDefault(); event.stopPropagation(); return;
                            }
                            if (typeof listener === 'function') return listener.apply(this, arguments);
                            if (listener && typeof listener.handleEvent === 'function') return listener.handleEvent(event);
                        };
                        safeListeners.set(listener, safeListener);
                    }
                    return origAddListener.call(this, type, safeListener, options);
                }
                return origAddListener.call(this, type, listener, options);
            };
            window.removeEventListener = function(type, listener, options) {
                if ((type === 'unhandledrejection' || type === 'error') && listener && safeListeners.has(listener)) {
                    listener = safeListeners.get(listener);
                }
                return origRemoveListener.call(this, type, listener, options);
            };

            // 2. Бронируем декодер (Умный авто-повтор после сна)
            if (typeof Image !== 'undefined' && Image.prototype.decode && !Image.prototype.__safeDecode) {
                Image.prototype.__safeDecode = true;
                const origDecode = Image.prototype.decode;
                Image.prototype.decode = function() {
                    return origDecode.call(this).catch(e => {
                        if (e.name === 'AbortError' || (e.message && e.message.toLowerCase().includes('aborted'))) {
                            // Не зависаем вечно! Ждем включения экрана и пробуем загрузить картинку снова
                            return new Promise(resolve => {
                                const retry = () => resolve(origDecode.call(this).catch(()=>{}));
                                if (document.hidden) {
                                    const handler = () => { if (!document.hidden) { document.removeEventListener('visibilitychange', handler); retry(); } };
                                    document.addEventListener('visibilitychange', handler);
                                } else {
                                    setTimeout(retry, 100);
                                }
                            });
                        }
                        throw e;
                    });
                };
            }
        }
    }

    // ============================================================================
    // 4. СИСТЕМА ОБЛАЧНЫХ СОХРАНЕНИЙ
    // ============================================================================
    function setupCloudSaves() {
        // Куда слать сейвы — говорит сервер: у игры на своём адресе это её собственный вход
        const CLOUD_BASE = (window.__RPG && window.__RPG.saves) || '/api/saves';
        const CLOUD_INIT_GRACE_MS = 1800;
        const CLOUD_RETRY_MAX = 3;

        const fastCoreTimer = setInterval(() => {
            if (typeof StorageManager !== 'undefined') StorageManager.isLocalMode = () => false;
            if (typeof DataManager !== 'undefined') { 
                if (!DataManager.setAutoSaveFileId) DataManager.setAutoSaveFileId = () => {}; 
                if (!DataManager.autoSaveFileId) DataManager.autoSaveFileId = () => 1; 
                clearInterval(fastCoreTimer);
            }
        }, 5);
        setTimeout(() => clearInterval(fastCoreTimer), 10000);

        const gameId = GAME_ID;
        let pulledSaves = {}; 
        let cloudReady = false; 
        let cloudFetchFailed = false; 
        const cloudInitStartedAt = Date.now();

        const QUEUE_KEY = `_rpg_offline_queue_${WHO ? WHO + '_' : ''}${gameId}`;
        function getQueue() { try { return JSON.parse(localStorage.getItem(QUEUE_KEY) || '{}'); } catch(e) { return {}; } }
        // Очередь под прежним, «исправленным» именем игры (см. GAME_ID) — в очередь под настоящим
        // (человеку не нужна: до него очередей под прежним именем не было)
        if (LEGACY_GAME_ID !== gameId && !WHO) {
            try {
                const legacyKey = `_rpg_offline_queue_${LEGACY_GAME_ID}`;
                const legacy = JSON.parse(localStorage.getItem(legacyKey) || 'null');
                if (legacy && typeof legacy === 'object') {
                    const q = getQueue();
                    for (const k of Object.keys(legacy)) {
                        if (!q[k] || (Number(legacy[k] && legacy[k].updatedAt) || 0) > (Number(q[k].updatedAt) || 0)) q[k] = legacy[k];
                    }
                    localStorage.setItem(QUEUE_KEY, JSON.stringify(q));
                    localStorage.removeItem(legacyKey);
                }
            } catch (e) {}
        }
        // localStorage один на все игры библиотеки и всего около 5 МБ, а сейв большой
        // игры — мегабайт. Не влезло — не повод срывать сохранение: отправка на сервер
        // всё равно уходит. Раньше исключение отсюда прерывало сохранение ещё до отправки
        function saveQueue(q) {
            try { localStorage.setItem(QUEUE_KEY, JSON.stringify(q)); return true; }
            catch (e) { return false; }
        }
        // То, что не влезло в очередь, держим в памяти вкладки: вернётся сеть — отправим
        const memQueue = {};

        const syncDiv = document.createElement('div');
        syncDiv.id = '_cloud_sync_ui';
        // Общая плашка поверх игры (_mk_plate, как сообщения и «Перевожу…»); состояние — полосой слева, а не заливкой
        syncDiv.className = '_mk_plate';
        // Место С: по центру области игры (не на панели П справа), слой сообщений — ниже перемотки и «Скрыть»
        syncDiv.style.cssText = 'display:none; position:fixed; top:15px; left:var(--rpg-cx, 50%); transform:translateX(-50%); width:max-content; max-width:min(calc(var(--rpg-aw, 100vw) - 24px), 520px); padding:7px 16px; z-index:2147483630; text-align:center; border-left:3px solid var(--mk-gold); pointer-events:none;';
        document.body.appendChild(syncDiv);

        let syncCount = 0;
        function showSync(active, status = 'ok') {
            if (!syncDiv) return;
            if (active) { 
                syncCount++; syncDiv.textContent = T.sync_busy; syncDiv.style.borderLeftColor = 'var(--mk-gold)'; syncDiv.style.display = 'block'; stackCol();
            } else { 
                syncCount--; 
                if (syncCount <= 0) { 
                    syncCount = 0; 
                    if (status === 'ok') { syncDiv.textContent = T.sync_ok; syncDiv.style.borderLeftColor = 'var(--mk-ok)'; }
                    else if (status === 'offline') { syncDiv.textContent = T.sync_offline; syncDiv.style.borderLeftColor = 'var(--mk-gold-light)'; }
                    else if (status === 'lost') { syncDiv.textContent = T.sync_lost; syncDiv.style.borderLeftColor = 'var(--mk-danger)'; }
                    else if (status === 'conflict') { syncDiv.textContent = T.sync_conflict; syncDiv.style.borderLeftColor = 'var(--mk-gold-light)'; }
                    else { syncDiv.textContent = T.sync_error; syncDiv.style.borderLeftColor = 'var(--mk-danger)'; }
                    // Текст сменился — ширина тоже: место в столбике заново
                    stackCol();
                    // Предупреждение о несохранённом висит дольше: его нельзя пропустить
                    setTimeout(() => { if (syncCount === 0) { syncDiv.style.display = 'none'; stackCol(); } }, status === 'lost' ? 8000 : status === 'conflict' ? 6000 : 2000);
                } 
            }
        }

        async function retryFetch(url, init, retries = CLOUD_RETRY_MAX) {
            let lastErr;
            for (let i = 0; i <= retries; i++) { 
                try { return await fetch(url, init); } 
                catch (e) { lastErr = e; await new Promise(r => setTimeout(r, 250 * Math.pow(2, i))); } 
            }
            throw lastErr;
        }

        function normalizeCloudPayload(raw) {
            const out = {}; 
            if (!raw || typeof raw !== 'object') return out;
            for (const k of Object.keys(raw)) {
                const v = raw[k];
                out[k] = (v && typeof v === 'object' && 'value' in v) ? { value: String(v.value ?? ''), updatedAt: Number(v.updatedAt || 0) } : { value: String(v ?? ''), updatedAt: 0 };
            }
            return out;
        }

        function chooseNewer(a, b) { if (!a) return b; if (!b) return a; return (b.updatedAt || 0) >= (a.updatedAt || 0) ? b : a; }
        function getEntry(key) { return pulledSaves[key]; } 
        function hasEntry(key) { return pulledSaves[key] !== undefined; }

        async function processOfflineQueue() {
            if (!navigator.onLine) return;
            const q = getQueue();
            const pending = { ...q };
            for (const k of Object.keys(memQueue)) pending[k] = chooseNewer(pending[k], memQueue[k]);
            const keys = Object.keys(pending);
            if (keys.length === 0) return;

            showSync(true);
            let allOk = true;
            let conflict = false;

            for (const key of keys) {
                try {
                    const res = await retryFetch(`${CLOUD_BASE}/${encodeURIComponent(gameId)}/${encodeURIComponent(key)}`, { 
                        method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(pending[key]) 
                    });
                    if (res.ok) {
                        // Сейв из очереди старше того, что на сервере: сервер положил его в историю
                        if ((await res.json().catch(() => ({}))).kept === 'server') conflict = true;
                        delete q[key];
                        if (memQueue[key] && memQueue[key].updatedAt <= pending[key].updatedAt) delete memQueue[key];
                    } else allOk = false;
                } catch(e) { allOk = false; }
            }
            saveQueue(q);
            showSync(false, !allOk ? 'error' : conflict ? 'conflict' : 'ok');
        }

        window.addEventListener('online', () => track(processOfflineQueue()));

        async function fetchCloudSaves() {
            try {
                const res = await retryFetch(`${CLOUD_BASE}/${encodeURIComponent(gameId)}?_t=${Date.now()}`, { method: 'GET', credentials: 'same-origin', cache: 'no-store' });
                if (!res.ok) throw new Error('HTTP ' + res.status);
                
                const cloudData = normalizeCloudPayload(await res.json());
                const localQueue = getQueue();
                
                for (const k of Object.keys(cloudData)) pulledSaves[k] = chooseNewer(pulledSaves[k], cloudData[k]);
                for (const k of Object.keys(localQueue)) pulledSaves[k] = chooseNewer(pulledSaves[k], localQueue[k]);

                cloudReady = true; cloudFetchFailed = false;
                try { const sc = (typeof SceneManager !== 'undefined' && SceneManager._scene) ? SceneManager._scene : null; if (sc?.refresh) sc.refresh(); if (sc?._listWindow?.refresh) sc._listWindow.refresh(); } catch (_) {}
                track(processOfflineQueue());
            } catch (e) { 
                cloudFetchFailed = true; cloudReady = true; 
                const localQueue = getQueue();
                for (const k of Object.keys(localQueue)) pulledSaves[k] = chooseNewer(pulledSaves[k], localQueue[k]);
            }
        }

        // Запросы к облаку, которые ещё идут: перед уходом из игры их дожидаемся (leaveGame)
        const inflight = new Set();
        const track = (p) => { const done = () => inflight.delete(p); inflight.add(p); p.then(done, done); return p; };

        // Данные плагинов (общие сейвы, настройки — см. setupGameStorage) уходят тихо и не
        // чаще раза в полсекунды: плагин может писать их подряд, а значок «Сохранено» — для сейвов
        const pendingSend = {};
        function uploadToCloud(key, value, opts = {}) {
            const payload = { value: String(value), updatedAt: Date.now() };
            // Слот — и снимок экрана к нему (в библиотеке видно, где был, когда сохранился). Снимаем сейчас, а отправляем,
            // когда сервер принял сам сейв: снимок привязан к его времени
            let shot = '';
            if (!opts.quiet && /file\d+$/i.test(key)) { try { shot = sceneShot(); } catch (e) { shot = ''; } }
            pulledSaves[key] = chooseNewer(pulledSaves[key], payload); 
            const q = getQueue(); q[key] = payload;
            // Не влезло в localStorage — сейв держится в памяти, пока вкладка открыта
            const queued = saveQueue(q);
            if (queued) delete memQueue[key]; else memQueue[key] = payload;
            const ui = opts.quiet ? () => {} : showSync;
            const send = () => {
                delete pendingSend[key];
                ui(true);
                if (!navigator.onLine) { ui(false, queued ? 'offline' : 'lost'); return; }
                track(retryFetch(`${CLOUD_BASE}/${encodeURIComponent(gameId)}/${encodeURIComponent(key)}`, { 
                    method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) 
                }).then(async r => {
                    if (r.ok) {
                        // Пока шёл запрос, могли записать новее — его из очереди не убираем
                        const qNew = getQueue();
                        if (qNew[key] && qNew[key].updatedAt <= payload.updatedAt) { delete qNew[key]; saveQueue(qNew); }
                        if (memQueue[key] === payload) delete memQueue[key];
                        // На сервере этот слот новее (сохранялись на другом устройстве): присланный — в истории
                        const body = await r.json().catch(() => ({}));
                        ui(false, body.kept === 'server' ? 'conflict' : 'ok');
                        if (shot && body.kept !== 'server') sendShot(key, shot, payload.updatedAt);
                    } else ui(false, queued ? 'error' : 'lost');
                }).catch(() => ui(false, queued ? 'offline' : 'lost')));
            };
            if (pendingSend[key]) clearTimeout(pendingSend[key].timer);
            if (opts.quiet) pendingSend[key] = { timer: setTimeout(send, 500), send }; else send();
        }

        function sendShot(key, thumb, updatedAt) {
            track(fetch(`${CLOUD_BASE}/${encodeURIComponent(gameId)}/${encodeURIComponent(key)}/shot`, {
                method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ thumb, updatedAt }),
            }).catch(() => {}));
        }

        function deleteFromCloud(key, opts = {}) {
            if (pendingSend[key]) clearTimeout(pendingSend[key].timer);
            delete pendingSend[key];
            delete pulledSaves[key]; delete memQueue[key];
            const q = getQueue(); delete q[key]; saveQueue(q);
            const ui = opts.quiet ? () => {} : showSync;
            ui(true);
            if (!navigator.onLine) { ui(false, 'offline'); return; }

            track(retryFetch(`${CLOUD_BASE}/${encodeURIComponent(gameId)}/${encodeURIComponent(key)}`, { method: 'DELETE', credentials: 'same-origin', cache: 'no-store' })
                .then(r => ui(false, r.ok ? 'ok' : 'error')).catch(() => ui(false, 'offline')));
        }

        // Ключи, под которыми сейвы пишет сам движок MV: их в облако отправляет обёртка движка
        // (injectMVEngine). Имена бывают свои — «RPG Willow Quay File1», —
        // поэтому запоминаем их, когда движок ими пользуется
        const engineKeys = new Set();
        cloudApi = {
            ready: () => cloudReady,
            engineKey: (key) => engineKeys.has(key.replace(/bak$/, '')),
            get: (key) => (pulledSaves[key] !== undefined ? pulledSaves[key].value : null),
            keys: () => Object.keys(pulledSaves),
            put: (key, value) => uploadToCloud(key, value, { quiet: true }),
            remove: (key) => deleteFromCloud(key, { quiet: true }),
            // Отложенное — отправить сразу; ответ — когда всё, что в пути, долетело
            flush: () => {
                Object.values(pendingSend).forEach(p => { clearTimeout(p.timer); p.send(); });
                return Promise.allSettled([...inflight]);
            },
        };

        function canOptimisticallyShowExists(localExists) {
            if (cloudReady) return false;
            return ((Date.now() - cloudInitStartedAt) <= CLOUD_INIT_GRACE_MS) ? true : !!localExists;
        }

        function injectMZEngine() {
            // Сейвы MZ лежат в IndexedDB под ключом движка; человеку — с его приставкой (приставка спереди: MZ режет ключи по
            // префиксу forageKey('') и такой срез остаётся верным)
            if (WHO && typeof StorageManager.forageKey === 'function' && !StorageManager.forageKey.__rpgWho) {
                const _forageKey = StorageManager.forageKey;
                StorageManager.forageKey = function() { return WHO + '.' + _forageKey.apply(this, arguments); };
                StorageManager.forageKey.__rpgWho = true;
            }
            // forageKey читает $dataSystem.advanced.gameId, а база грузится уже после Scene_Boot.create. Плагины (достижения, списки
            // концовок) читают «глобальное» сохранение именно там: в самой игре (NW.js) сейвы идут в файлы и ключ не нужен, у нас
            // isLocalMode всегда false — и без ожидания игра падала на старте. Ждём базу кадр за кадром
            const dbReady = () => typeof $dataSystem !== 'undefined' && !!$dataSystem;
            let dbWait = null, queued = 0;
            const afterDatabase = (run) => {
                // Всегда Promise: MZ зовёт .then у результата, а облачное значение — готовая строка
                if (!queued && dbReady()) { try { return Promise.resolve(run()); } catch (e) { return Promise.reject(e); } }
                // Предела по времени нет: отказ плагин принял бы за пустое сохранение и записал бы пустой список поверх настоящего.
                // Пока базы нет, игра всё равно не стартует, а опрос дешёвый. Очередь общая — запись и чтение идут в том порядке, как позваны
                if (!dbWait) dbWait = new Promise((resolve) => { const tick = () => { if (dbReady()) resolve(); else setTimeout(tick, 16); }; tick(); });
                queued++;
                return dbWait.then(() => { queued--; return run(); });
            };
            const _saveToForage = StorageManager.saveToForage; 
            StorageManager.saveToForage = function(saveName, zip) { uploadToCloud(`MZ_${saveName}`, zip); const self = this, args = arguments; return afterDatabase(() => _saveToForage.apply(self, args)); };
            const _loadFromForage = StorageManager.loadFromForage; 
            StorageManager.loadFromForage = function(saveName) { const key = `MZ_${saveName}`; const self = this, args = arguments; return afterDatabase(() => { if (cloudReady && hasEntry(key)) return getEntry(key).value; return _loadFromForage.apply(self, args); }); };
            const _removeForage = StorageManager.removeForage; 
            StorageManager.removeForage = function(saveName) { deleteFromCloud(`MZ_${saveName}`); const self = this, args = arguments; return afterDatabase(() => _removeForage.apply(self, args)); };
            const _forageExists = StorageManager.forageExists; 
            StorageManager.forageExists = function(saveName) { const local = dbReady() ? _forageExists.apply(this, arguments) : false; if (!cloudReady) return canOptimisticallyShowExists(local); return hasEntry(`MZ_${saveName}`) || local; };
        }

        function injectMVEngine() {
            const _loadFromWebStorage = StorageManager.loadFromWebStorage; 
            StorageManager.loadFromWebStorage = function(saveFileId) { 
                const key = this.webStorageKey(saveFileId); 
                engineKeys.add(key);
                if (cloudReady && hasEntry(key)) {
                    let val = getEntry(key).value;
                    if (val && typeof val === 'string' && !val.trim().startsWith('{') && !val.trim().startsWith('[')) {
                        try { if (typeof LZString !== 'undefined') { const decompressed = LZString.decompressFromBase64(val); if (decompressed) val = decompressed; } } catch(e) {}
                    }
                    return val;
                }
                return _loadFromWebStorage.apply(this, arguments); 
            };
            if (StorageManager.webStorageExists) { 
                const _webStorageExists = StorageManager.webStorageExists; 
                StorageManager.webStorageExists = function(saveFileId) { engineKeys.add(this.webStorageKey(saveFileId)); const local = _webStorageExists.apply(this, arguments); if (!cloudReady) return canOptimisticallyShowExists(local); return hasEntry(this.webStorageKey(saveFileId)) || local; }; 
            }
            // Копия в браузере — запасная: сейв уже ушёл на сервер (или в очередь).
            // localStorage один на все игры и быстро кончается: слот большой игры весит
            // мегабайт. Раньше переполнение здесь
            // бросало исключение, движок считал сохранение проваленным и в блоке спасения
            // удалял слот — вместе с его копией на сервере
            const _saveToWebStorage = StorageManager.saveToWebStorage; 
            StorageManager.saveToWebStorage = function(saveFileId, json) {
                engineKeys.add(this.webStorageKey(saveFileId));
                uploadToCloud(this.webStorageKey(saveFileId), json);
                try { return _saveToWebStorage.apply(this, arguments); }
                catch (e) { console.warn('[RPG Fixes] Копия сейва в браузере не записана (нет места), на сервере он есть:', e && e.name); }
            };
            // Резервная копия слота перед записью — тоже только в браузере и тоже не повод
            // срывать сохранение
            if (StorageManager.backup) {
                const _backup = StorageManager.backup;
                StorageManager.backup = function() {
                    try { return _backup.apply(this, arguments); }
                    catch (e) { console.warn('[RPG Fixes] Резервная копия слота в браузере не записана:', e && e.name); }
                };
            }

            // Если сохранение всё же упало (например, ошибка плагина), MV в блоке спасения
            // удаляет слот и возвращает резервную копию. Это удаление на сервер не пускаем:
            // там лежит предыдущий, целый сейв этого слота. Обёртку ставим и сейчас, и
            // после загрузки плагинов — плагин мог заменить saveGame своей версией
            let saving = 0;
            const guardSaveGame = () => {
                if (typeof DataManager === 'undefined' || !DataManager.saveGame || DataManager.saveGame.__rpgGuarded) return;
                const _saveGame = DataManager.saveGame;
                DataManager.saveGame = function() {
                    saving++;
                    try {
                        const r = _saveGame.apply(this, arguments);
                        // Когда игра сохранилась своим меню — для вопроса при закрытии вкладки (setupSceneMarks). MZ сохраняет
                        // обещанием — время, когда оно выполнилось
                        const done = () => { window.__rpgSavedAt = Date.now(); };
                        if (r && typeof r.then === 'function') r.then(done, () => {}); else if (r !== false) done();
                        return r;
                    } finally { saving--; }
                };
                DataManager.saveGame.__rpgGuarded = true;
            };
            guardSaveGame();
            const guardTimer = setInterval(guardSaveGame, 500);
            setTimeout(() => clearInterval(guardTimer), 30000);

            const _removeWebStorage = StorageManager.removeWebStorage; 
            StorageManager.removeWebStorage = function(saveFileId) {
                engineKeys.add(this.webStorageKey(saveFileId));
                if (!saving) deleteFromCloud(this.webStorageKey(saveFileId));
                return _removeWebStorage.apply(this, arguments);
            };
        }

        fetchCloudSaves();
        // Игра стартует, когда сейвы из облака уже пришли. Иначе то, что игра и плагины
        // читают при запуске (список сохранений MZ, общий сейв, открытые сцены), на новом
        // устройстве оказалось бы пустым, и первая же запись затёрла бы облачную копию.
        // Обычно облако приходит раньше, чем игра загрузится; без сети ждать нечего, и
        // дольше 4 секунд не ждём. Проверка — до исходной: MZ в ней и читает сохранения
        const bootGate = setInterval(() => {
            if (typeof Scene_Boot === 'undefined' || !Scene_Boot.prototype.isReady) return;
            clearInterval(bootGate);
            const _isReady = Scene_Boot.prototype.isReady;
            Scene_Boot.prototype.isReady = function() {
                if (!cloudReady && Date.now() - cloudInitStartedAt < 4000) return false;
                return _isReady.apply(this, arguments);
            };
        }, 20);
        setTimeout(() => clearInterval(bootGate), 15000);
        const hookTimer = setInterval(() => {
            if (typeof StorageManager === 'undefined') return;
            if (StorageManager.saveToForage) { clearInterval(hookTimer); injectMZEngine(); } 
            else if (StorageManager.saveToWebStorage) { clearInterval(hookTimer); injectMVEngine(); }
        }, 100);
        setTimeout(() => clearInterval(hookTimer), 15000);
        window.addEventListener('pageshow', () => { if (cloudFetchFailed) fetchCloudSaves(); });
    }

    // Хранилище браузера — своё у каждой игры. Все игры библиотеки открываются с одного
    // адреса, а localStorage у адреса один. MV хранит сейвы под одинаковыми для всех игр
    // ключами («RPG File1», «RPG Global», «RPG Config»), плагины — под своими: «RPG Common»
    // у UTA_CommonSave один на все его игры. Игры видели чужие сейвы, затирали друг другу слоты,
    // общие сейвы и громкость, а без сети игра загружала то, что записала другая. Теперь
    // ключи игры живут под её именем («rpgm:<игра>:RPG File1»), как на компьютере в папке
    // игры. Свои ключи rpg-fixes (rpg_*, rpgfix*, _rpg*) остаются общими
    function setupGameStorage() {
        let ls = null;
        try { ls = window.localStorage; } catch (_) {}
        const P = window.Storage && Storage.prototype;
        if (!ls || !P || P.__rpgGameStorage) return;
        const raw = { get: P.getItem, set: P.setItem, remove: P.removeItem, key: P.key, clear: P.clear };
        const lengthOf = Object.getOwnPropertyDescriptor(P, 'length').get;
        const NS = `rpgm:${WHO ? WHO + '/' : ''}${GAME_ID}:`;
        const ours = (k) => /^(rpg_|rpgfix|_rpg|rpgm:)/.test(k);
        const rget = (k) => { try { return raw.get.call(ls, k); } catch (_) { return null; } };
        const rkeys = () => { const out = []; try { for (let i = 0; i < lengthOf.call(ls); i++) out.push(raw.key.call(ls, i)); } catch (_) {} return out; };
        // Сейвы MV уходят в облако обёрткой движка (setupCloudSaves). Здесь через облако идут
        // остальные ключи игры — общие сейвы и настройки плагинов, файлы её папки save/ — под
        // приставкой «LS:»: в том же виде, что в браузере, и не путаясь с ключами движка
        const mvSave = (k) => /^RPG (File\d+(bak)?|Global)$/.test(k);
        // Не сейвы: очередь событий аналитики (GameAnalytics SDK — «GA::<ключ>::ga_event» и т. п.) и её проба хранилища
        // меняются каждые несколько секунд — остаются в браузере, на сервер и в резервные копии не идут
        const viaCloud = (k) => !/^RPG (File\d+(bak)?|Global|Config)$/.test(k) && !k.includes('/') && !/^localforage/.test(k) && !/^GA::/.test(k) && k !== 'testingLocalStorage' && !(cloudApi && cloudApi.engineKey(k));
        const CK = (k) => 'LS:' + k;

        // Какие ключи игра уже трогала. Прежнее общее значение ключа она забирает себе
        // один раз — иначе удалённое игрой возвращалось бы из общего
        const SEEN = NS + '~seen';
        let seen;
        try { seen = new Set(JSON.parse(rget(SEEN) || '[]')); } catch (_) { seen = new Set(); }
        const markSeen = (k) => {
            if (seen.has(k)) return;
            seen.add(k);
            try { raw.set.call(ls, SEEN, JSON.stringify([...seen])); } catch (_) {}
        };

        // Прежние сейвы MV лежат под общими ключами. Свои — те, где записано название этой
        // игры (MV пишет его в список сохранений): переносим их к ней один раз, пока их нет
        // в её части. Чужие не трогаем — их заберёт своя игра
        let mvAdopted = false;
        // Человеку общие ключи не переносим: они остались от владельца или другого человека в этом браузере
        function adoptMvSaves() {
            if (mvAdopted || WHO) return;
            const DONE = NS + '~mv';
            if (rget(DONE)) { mvAdopted = true; return; }
            // Название — из данных игры: до их загрузки не понять, какие сейвы её
            if (!window.$dataSystem || typeof LZString === 'undefined') return;
            mvAdopted = true;
            try { raw.set.call(ls, DONE, '1'); } catch (_) {}
            const unpack = (s) => { try { return s ? JSON.parse(LZString.decompressFromBase64(s)) : null; } catch (_) { return null; } };
            const pack = (v) => LZString.compressToBase64(JSON.stringify(v));
            const old = unpack(rget('RPG Global'));
            if (!Array.isArray(old)) return;
            const mine = unpack(rget(NS + 'RPG Global'));
            const list = Array.isArray(mine) ? mine : [];
            let moved = 0;
            old.forEach((info, i) => {
                if (!i || !info || info.title !== $dataSystem.gameTitle || list[i]) return;
                const file = rget('RPG File' + i);
                if (!file || rget(NS + 'RPG File' + i) !== null) return;
                try {
                    raw.set.call(ls, NS + 'RPG File' + i, file);
                    const bak = rget('RPG File' + i + 'bak');
                    if (bak) raw.set.call(ls, NS + 'RPG File' + i + 'bak', bak);
                    list[i] = info;
                    old[i] = null;
                    moved++;
                    // Перенесённое из общего убираем: место в localStorage одно на все игры
                    raw.remove.call(ls, 'RPG File' + i);
                    raw.remove.call(ls, 'RPG File' + i + 'bak');
                } catch (_) {}
            });
            if (!moved) return;
            try { raw.set.call(ls, NS + 'RPG Global', pack(list)); } catch (_) {}
            try { if (old.some(Boolean)) raw.set.call(ls, 'RPG Global', pack(old)); else raw.remove.call(ls, 'RPG Global'); } catch (_) {}
            console.log(`[RPG Fixes] 💾 Прежние сейвы этой игры перенесены в её хранилище: ${moved}`);
        }

        function get(k) {
            if (mvSave(k)) adoptMvSaves();
            if (viaCloud(k) && cloudApi && cloudApi.ready()) {
                const c = cloudApi.get(CK(k));
                if (c !== null) {
                    if (rget(NS + k) !== c) { try { raw.set.call(ls, NS + k, c); } catch (_) {} }
                    return c;
                }
            }
            let v = rget(NS + k);
            if (v === null && !mvSave(k) && !seen.has(k) && !WHO) {
                markSeen(k);
                const shared = rget(k);
                if (shared !== null) { try { raw.set.call(ls, NS + k, shared); } catch (_) {} v = shared; }
            }
            return v;
        }
        function set(k, v) {
            v = String(v);
            markSeen(k);
            // Сначала в облако: не влезет в браузер — не пропадёт
            if (viaCloud(k) && cloudApi) cloudApi.put(CK(k), v);
            raw.set.call(ls, NS + k, v);
        }
        function remove(k) {
            markSeen(k);
            if (viaCloud(k) && cloudApi) cloudApi.remove(CK(k));
            raw.remove.call(ls, NS + k);
        }
        // clear() стёр бы данные всех игр и самой библиотеки — стираем только эту игру
        function clearGame() {
            rkeys().filter(k => k && k.startsWith(NS) && !k.startsWith(NS + '~')).forEach(k => { try { raw.remove.call(ls, k); } catch (_) {} });
        }

        P.getItem = function(k) { if (this !== ls || ours(String(k))) return raw.get.apply(this, arguments); return get(String(k)); };
        P.setItem = function(k, v) { if (this !== ls || ours(String(k))) return raw.set.apply(this, arguments); return set(String(k), v); };
        P.removeItem = function(k) { if (this !== ls || ours(String(k))) return raw.remove.apply(this, arguments); return remove(String(k)); };
        P.clear = function() { if (this !== ls) return raw.clear.apply(this, arguments); return clearGame(); };
        // «Есть ли ключ» плагины спрашивают и так: localStorage.hasOwnProperty(key) (DKTools.IO.WebStorage).
        // Ключи игры лежат под её приставкой, и обычный ответ был бы «нет» всегда: DKTools_Localization
        // не видел сохранённого языка и после выбора возвращал к выбору языка по кругу (Moonlit
        // Library). Отвечаем по хранилищу игры. Повесить функцию прямо на
        // localStorage нельзя — присвоение там становится записью строки, — поэтому на прототип
        const ownHas = Object.prototype.hasOwnProperty;
        P.hasOwnProperty = function(k) {
            if (this !== ls || ours(String(k))) return ownHas.call(this, k);
            return get(String(k)) !== null;
        };
        P.__rpgGameStorage = true;

        gameStorage = {
            get, set, remove,
            // Ключи игры с этим началом — в браузере и в облаке (для fs.readdirSync)
            list: (prefix) => {
                const out = new Set();
                rkeys().forEach(k => { if (k && k.startsWith(NS + prefix)) out.add(k.slice(NS.length)); });
                if (cloudApi && cloudApi.ready()) cloudApi.keys().forEach(k => { if (k.startsWith(CK(prefix))) out.add(k.slice(3)); });
                return [...out];
            },
        };
    }

    // ============================================================================
    // 5. ИНТЕРФЕЙС: МЕНЮ ⚙ И ЭКРАННОЕ УПРАВЛЕНИЕ
    // ============================================================================
    const IS_IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const IS_MOBILE = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent) || IS_IOS;
    // По строке браузера телефон узнаётся не всегда: Chrome на больших Android-планшетах
    // (Lenovo IdeaTab Pro и т. п.) по умолчанию открывает сайты «как на компьютере» и
    // называет себя Linux — экранного управления там не было вовсе. Поэтому смотрим и на
    // сам экран: есть ли сенсор и чем в основном управляют — пальцем или мышью
    const HAS_TOUCH = IS_MOBILE || navigator.maxTouchPoints > 0 || 'ontouchstart' in window;
    const TOUCH_FIRST = IS_MOBILE || !!(window.matchMedia && matchMedia('(pointer: coarse)').matches);
    // Экранное управление показывает себя само при касании экрана (setupTouchControls); это
    // касание ловим здесь, раньше перехватчика касаний по игре — он их глотает
    let showTouchControls = () => {};
    let shutKeysPanel = () => {};   // убрать полоску ⌨ (оттуда же)
    // Наши окна и кнопки поверх игры. И окно чит-меню: без этого его на телефоне нельзя
    // было нажать пальцем
    const OUR_UI = '#_sys_menu_container, #_mob_ctrl, #_fps_monitor, #_spike_panel, #_cheats, #_panic, #_near, #_trade, #_trade_card, #_map_note';
    // Остальные наши окна: своё касание они берут сами, а жестам по картинке (реплика, имя, «Рядом») оно не достаётся
    const OUR_LAYERS = '#_rewind, #_keys, #_hints, #_codehelp, #_whois, #_shot, #_goal, #_game_note';
    // Поля и кнопки, которые ставит поверх картинки сама игра: «Retry» на экране ошибки
    // загрузки, окна ввода имени и пароля у плагинов
    const GAME_CONTROLS = 'button, input, textarea, select, a[href], label, [contenteditable="true"]';
    const isGameControl = (el) => !!(el && el.closest && el.closest(GAME_CONTROLS) && !el.closest(OUR_UI));

    // Значки одной тонкой линией, цвет берут от текста. Раньше у каждого пункта был
    // свой смайлик: на каждой платформе они рисуются по-своему и выглядели случайными
    const ICONS = {
        gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
        home: '<path d="M3 11l9-7 9 7"/><path d="M5.5 9.5V20h13V9.5"/><path d="M10 20v-5h4v5"/>',
        restart: '<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3"/><path d="M4.5 4v4h4"/>',
        fullscreen: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
        stretch: '<path d="M3 12h18"/><path d="M7 8l-4 4 4 4M17 8l4 4-4 4"/>',
        smooth: '<path d="M3 15c3-6 6-6 9 0s6 6 9 0"/>',
        turbo: '<path d="M4 6l7 6-7 6zM13 6l7 6-7 6z"/>',
        auto: '<circle cx="12" cy="12" r="8.5"/><path d="M10 8.5l5 3.5-5 3.5z"/>',
        // Страница реплики целиком и шкала темпа: у «Авто», «Текст сразу» и «Темпа» был один значок на троих
        instant: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 10h10M7 14h7"/>',
        pace: '<path d="M5.6 18a8.5 8.5 0 1 1 12.8 0"/><path d="M12 13l4-4.5"/>',
        clean: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 16l5-5 4 4 3-3 6 6"/>',
        mute: '<path d="M4 9.5h4l5-4v13l-5-4H4z"/><path d="M16.5 9.5l5 5M21.5 9.5l-5 5"/>',
        tap: '<circle cx="12" cy="12" r="2.5"/><circle cx="12" cy="12" r="7"/>',
        awake: '<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M11 17.5h2"/>',
        keys: '<rect x="3" y="7" width="18" height="10" rx="2"/><path d="M7 11h.01M11 11h.01M15 11h.01M8 14h8"/>',
        skip: '<path d="M4 7l6 5-6 5M11 7l6 5-6 5"/>',
        route: '<circle cx="6" cy="18" r="2"/><circle cx="18" cy="6" r="2"/><path d="M8 18h5.5a3.5 3.5 0 0 0 0-7h-3a3.5 3.5 0 0 1 0-7H16"/>',
        wand: '<path d="M4 20L15 9"/><path d="M15 3v3M18.5 5.5l-2 2M21 9h-3M18.5 12.5l-2-2"/>',
        fps: '<path d="M4 20h16M7 16v-4M12 16V8M17 16v-6"/>',
        pulse: '<path d="M3 12h4l2.5-6 4 12 2.5-6H21"/>',
        warn: '<path d="M12 4L3 19.5h18z"/><path d="M12 10v4.5M12 17.2v.01"/>',
        chevron: '<path d="M7 14.5l5-5 5 5"/>',
        prev: '<path d="M14.5 6l-6 6 6 6"/>',
        next: '<path d="M9.5 6l6 6-6 6"/>',
        bookmark: '<path d="M6.5 4h11v16l-5.5-4-5.5 4z"/>',
        book: '<path d="M5 4.5h10.5a3 3 0 0 1 3 3V20H8a3 3 0 0 1-3-3z"/><path d="M5 17a3 3 0 0 1 3-3h10.5M9 8.5h6"/>',
        rewind: '<path d="M11 6l-7 6 7 6zM20 6l-7 6 7 6z"/>',
        // Момент и перемотка в окнах поверх игры: звезда (как у «Оставить»), карандаш, отмена, корзина, «играть»
        star: '<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z"/>',
        pencil: '<path d="M4 20l1-4L16 5l3 3L8 19z"/><path d="M14 7l3 3"/>',
        undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
        trash: '<path d="M5 7h14M10 7V4.5h4V7M7 7l1 13h8l1-13"/>',
        play: '<path d="M8 5l11 7-11 7z"/>',
        close: '<path d="M6 6l12 12M18 6L6 18"/>',
        people: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="11" r="2.5"/><path d="M5.5 16.5c.6-1.8 2-2.7 3.5-2.7s2.9.9 3.5 2.7M15 10h3.5M15 13.5h3.5"/>',
        emote: '<path d="M4 5h16v11H11l-4 4v-4H4z"/><path d="M9 10.5h.01M12 10.5h.01M15 10.5h.01"/>',
        near: '<circle cx="8" cy="10" r="2.6"/><path d="M3.5 19c.5-2.8 2.3-4.3 4.5-4.3s4 1.5 4.5 4.3"/><path d="M13 4h8v6h-3.5L15 12.5V10h-2z"/>',
        trade: '<path d="M4 8h13l-3.5-3.5M20 16H7l3.5 3.5"/>',
        together: '<circle cx="8.5" cy="8.5" r="3"/><circle cx="16.5" cy="10" r="2.5"/><path d="M3 19c.6-3 2.8-4.6 5.5-4.6S13.4 16 14 19M15 14.6a5 5 0 0 1 1.5-.2c2.3 0 4 1.4 4.5 4"/>',
        film: '<rect x="3.5" y="4.5" width="17" height="15" rx="1.5"/><path d="M7.5 4.5v15M16.5 4.5v15M3.5 9.5h4M3.5 14.5h4M16.5 9.5h4M16.5 14.5h4"/>',
        hide: '<path d="M3 3l18 18"/><path d="M10.6 5.1A10 10 0 0 1 12 5c5 0 9 5 9 7a8.6 8.6 0 0 1-2.4 3.4M6.4 6.5C4.3 7.9 3 10.4 3 12c0 2 4 7 9 7a9.4 9.4 0 0 0 4.2-1"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
    };
    const icon = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ''}</svg>`;

    // Нажатие — когда палец отпустили там же, где коснулись. Раньше пункт срабатывал
    // в момент касания: лёжа на телефоне меню не влезает по высоте, и, листая его,
    // человек включал всё, до чего дотронулся. Сдвинул палец — это прокрутка, не нажатие
    function onTap(el, fn) {
        let start = null;
        el.addEventListener('pointerdown', (e) => {
            start = e.button === 0 ? { id: e.pointerId, x: e.clientX, y: e.clientY } : null;
        });
        el.addEventListener('pointermove', (e) => {
            if (start && e.pointerId === start.id && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) start = null;
        });
        // Браузер начал прокрутку — касание уже не наше
        el.addEventListener('pointercancel', () => { start = null; });
        el.addEventListener('pointerup', (e) => {
            // Два пальца — «скрыть» (setupTwoFingers): пункты под ними не нажимаются
            if (window.__rpgMulti) start = null;
            if (!start || e.pointerId !== start.id) return;
            start = null;
            // Щелчок, который браузер пошлёт следом, попал бы в то, что пункт открыл под пальцем (кнопку чит-меню) — гасим.
            // Только в той же точке: настоящий щелчок в другом месте проходит
            const x = e.clientX, y = e.clientY;
            const swallow = (ev) => { if (Math.hypot(ev.clientX - x, ev.clientY - y) < 16) { ev.stopPropagation(); ev.preventDefault(); } };
            document.addEventListener('click', swallow, { capture: true });
            setTimeout(() => document.removeEventListener('click', swallow, { capture: true }), 350);
            fn();
        });
        // С клавиатуры: Tab довёл до кнопки — Enter и пробел нажимают её, а не «ОК» в игре
        el.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            e.preventDefault();
            e.stopPropagation();
            if (!e.repeat) fn();
        });
    }

    // Меню ⚙ — «Пульт»: частые действия плитками сверху, переключатели двумя короткими разделами («Игра», «Экран»),
    // редкое (счётчик кадров, журнал подтормаживаний) — под «Ещё», выход — нижним рядом. Пункты приходят из разных частей
    // файла и в разное время (часть — после загрузки страницы), поэтому место и порядок задаёт этот список, по id: на экране
    // они всегда одни и те же. Пункт, которого тут нет, встаёт под «Ещё» — не теряется. Лёжа на телефоне меню в одну колонку
    // не влезает по высоте: плитки слева, переключатели справа (стили — в setupUIAndGamepad)
    const MENU_LAYOUT = {
        // Плиток восемь, 4×2: девятая дала бы третий ряд, и лёжа на маленьком телефоне меню перестало бы влезать без прокрутки.
        // «Куда идти» нужнее на виду, чем справка по клавишам — она ушла под «Ещё»
        tiles: ['_sys_shot', '_sys_rewind', '_sys_clean', '_sys_hide', '_sys_hints', '_sys_walk', '_sys_cheat', '_sys_together'],
        // Лёжа на телефоне справа влезает восемь строк: «Темп авто-текста» ставят один раз на игру — ему место под «Ещё»,
        // а «Текст сразу» — на виду рядом с «Авто». Онлайн — одной строкой «Рядом» (шары, фразы, люди, передача); на телефоне её
        // нет: вход — круглая кнопка рядом с ⚙ (ghosts.js)
        game: ['_sys_auto', '_sys_instant', '_sys_mute', '_sys_turbo', '_sys_near'],
        screen: ['_sys_stretch', '_sys_smooth', '_sys_fs', '_sys_touch'],
        // «Кто есть кто» отдельным пунктом нет: карточку открывает окно имени, а список людей — «Подсказки» («Кто здесь», «Все люди»)
        more: ['_sys_gallery', '_sys_skipread', '_sys_pace', '_sys_keys', '_sys_fps', '_sys_spikes', '_sys_awake'],
        foot: ['_sys_home', '_sys_restart'],
    };
    const menuItems = [];
    // «Ещё» раскрыто: null — человек сам не выбирал. Тогда раскрыто, если там что-то включено: иначе включённое не видно
    let moreOpen = null;
    function addMenuItem(item) { menuItems.push(item); renderMenu(); }
    const menuShown = () => !!document.getElementById('_sys_panel')?.classList.contains('_open');
    // Пока меню открыто, игра стоит, как под перемоткой: иначе «Авто» листает реплики, а бой идёт, пока человек ищет пункт. С гостями
    // «Играть вместе» и на загрузке — идёт (holdHook). Рамка по rpg:menu
    // прячет то, что лежит поверх меню: значок «Вместе», стук, приглашение
    function turnMenu(on) {
        document.getElementById('_sys_panel').classList.toggle('_open', on);
        document.getElementById('_sys_btn')?.classList.toggle('_open', on);
        document.getElementById('_mob_ctrl')?.classList.toggle('_menu_on', on);
        holdGame('menu', on);
        // Строка, что появилась до меню («Авто-текст включён»), на телефоне лежала бы на его плитках — уходит под него (gameNote вернёт)
        const note = on && document.getElementById('_game_note');
        if (note) note.style.zIndex = '2147483609';
        if (FRAMED) try { window.parent.postMessage({ type: 'rpg:menu', on }, '*'); } catch (e) { /* без рамки */ }
    }
    // Зовут на каждое касание мимо меню: закрытому делать нечего, а сброс клавиш сбивал бы ходьбу
    function closeMenu() {
        if (!menuShown()) return;
        document.querySelectorAll('#_sys_panel ._pad').forEach((el) => el.classList.remove('_pad'));
        // Фокус с клавиатуры — обратно игре: следующий Enter снова нажал бы ⚙ или пункт закрытого меню
        if (document.activeElement?.closest?.('#_sys_btn, #_sys_panel')) document.activeElement.blur();
        turnMenu(false);
        try { if (typeof Input !== 'undefined' && Input.clear) Input.clear(); if (typeof TouchInput !== 'undefined' && TouchInput.clear) TouchInput.clear(); } catch (e) { /* без сброса */ }
        if (window.__rpgRelatch) window.__rpgRelatch();
    }
    function openMenu() {
        const panel = document.getElementById('_sys_panel');
        // Угол с ⚙ спрятан (открыта полоса справа, шторка во весь экран): Start геймпада открыл бы меню, которого не видно
        if (!panel || menuShown() || getComputedStyle(panel.parentElement).visibility === 'hidden') return;
        // Карточка клавиш первого запуска (keysCard) не должна лежать поверх открытого меню, а полоска ⌨ — висеть под ним
        document.getElementById('_keys')?.remove();
        shutKeysPanel();
        turnMenu(true);
        renderMenu();   // состояние переключателей могло поменяться с клавиатуры
        // Открывают чаще всего ради плиток — меню всегда с начала, а не там, где его пролистали
        panel.scrollTop = 0;
    }
    // Переключили при открытом меню — ответ виден на самом переключателе, а строка легла бы на верхние плитки (gameNote молчит)
    let flipping = false;
    const flip = (fn) => { flipping = true; try { return fn(); } finally { flipping = false; } };
    // place: 'tile' — плитка (значок над подписью, клавиша в углу), 'foot' — нижний ряд, без него — строка
    function menuButton(item, place) {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = `_sys_item${place === 'tile' ? ' _sys_tile' : ''}${item.quiet ? ' _sys_quiet' : ''}`;
        el.id = item.id;
        // note — текущее значение пункта с выбором из нескольких («Темп авто-текста: Быстро»): в самой строке, золотым
        const note = item.note ? item.note() : '';
        // Клавишу в конце подписи «Турбо ×3 (T)» выносим вправо в рамку; сама подпись (и перевод) остаётся прежней
        const keyed = /^(.*\S)\s+\(([^()\s]{1,2})\)$/.exec(String(item.label));
        const text = keyed ? keyed[1] : item.label;
        // Плитке и нижнему ряду — короткая подпись («Момент», а не «Запомнить момент»): длинная в клетку не влезает.
        // Читалке экрана — прежнее полное имя
        const shown = (place && item.short) || text;
        if (shown !== text) el.setAttribute('aria-label', item.label);
        // Переключатель у плитки не рисуем: включённая плитка видна сама (_on)
        el.innerHTML = `<span class="_sys_ico">${icon(item.icon)}</span><span class="_sys_label">${shown}${note ? `: <span class="_sys_note">${note}</span>` : ''}</span>` + (keyed ? `<kbd class="_sys_key _mk_key">${keyed[2]}</kbd>` : '') + (item.isOn && place !== 'tile' ? '<span class="_sys_switch"></span>' : '');
        if (item.isOn) el.classList.toggle('_on', !!item.isOn());
        // Касание или кнопка A геймпада (setupPadKeys)
        el._activate = () => {
            // onClick вернул true — меню остаётся открытым (подтверждение перезапуска)
            const keepOpen = flip(() => item.onClick(el));
            if (item.isOn) el.classList.toggle('_on', !!item.isOn());
            else if (!keepOpen) closeMenu();
        };
        onTap(el, el._activate);
        return el;
    }
    // Читы включены с прошлого раза (injectCheats): точка на ⚙, чтобы не искать, почему игра идёт не как обычно
    let cheatsBadge = false;
    function renderMenu() {
        const panel = document.getElementById('_sys_panel');
        if (!panel) return;
        document.getElementById('_sys_btn')?.classList.toggle('_cheats_on', cheatsBadge);
        const placed = new Set(Object.values(MENU_LAYOUT).flat());
        const take = (name) => {
            const list = MENU_LAYOUT[name].map((id) => menuItems.find((i) => i.id === id)).filter((i) => i && !(i.hidden && i.hidden()));
            return name === 'more' ? list.concat(menuItems.filter((i) => !placed.has(i.id))) : list;
        };
        const box = (cls, kids) => { const el = document.createElement('div'); el.className = cls; el.append(...kids); return el; };
        // Нажали с клавиатуры «Ещё» или «Темп» — меню рисуется заново, а фокус остаётся на том же пункте
        const focused = panel.contains(document.activeElement) ? document.activeElement.id : '';
        panel.innerHTML = '';
        // Плитки. Какого-то пункта нет (игра открыта не из библиотеки — нет «Подсказок» и «Играть вместе») — сетка смыкается,
        // а последняя плитка неполного ряда тянется до края: пустой клетки в линиях нет
        const tiles = take('tiles');
        if (tiles.length) {
            const cols = tiles.length <= 4 ? tiles.length : tiles.length <= 6 ? 3 : 4;
            const grid = box('_sys_tiles', tiles.map((item) => menuButton(item, 'tile')));
            grid.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
            const rest = tiles.length % cols;
            if (rest) grid.lastChild.style.gridColumn = `span ${cols - rest + 1}`;
            panel.appendChild(grid);
        }
        const secs = [];
        for (const [name, title] of [['game', T.menu_game], ['screen', T.menu_screen]]) {
            const list = take(name);
            if (!list.length) continue;
            const head = box('_sys_h', []);
            head.textContent = title;
            secs.push(head, box('_sys_group', list.map((item) => menuButton(item))));
        }
        if (secs.length) panel.appendChild(box('_sys_secs', secs));
        const more = take('more');
        if (more.length) {
            const open = moreOpen === null ? more.some((i) => i.isOn && i.isOn()) : moreOpen;
            // true — меню остаётся открытым, раскрывается только «Ещё»
            const btn = menuButton({ id: '_sys_more', icon: 'chevron', label: T.menu_more, quiet: true, onClick: () => {
                moreOpen = !open;
                renderMenu();
                // Раскрыли внизу списка — новые строки под нижним краем: показать их, иначе кажется, что кнопка не сработала
                if (moreOpen) document.getElementById('_sys_more').scrollIntoView({ block: 'start' });
                return true;
            } });
            btn.setAttribute('aria-expanded', String(open));
            panel.appendChild(box(`_sys_fold${open ? ' _open' : ''}`, open ? [btn, box('_sys_group', more.map((item) => menuButton(item)))] : [btn]));
        }
        const foot = take('foot');
        if (foot.length) panel.appendChild(box('_sys_foot', foot.map((item) => menuButton(item, 'foot'))));
        if (focused) document.getElementById(focused)?.focus({ preventScroll: true });
    }

    function setupUIAndGamepad() {
        // Касание экрана показывает экранное управление, если его спрятали клавиатура или
        // геймпад. Слушаем раньше перехватчика касаний по игре (setupTouchModeToggle)
        window.addEventListener('pointerdown', (e) => {
            if (e.pointerType === 'touch') showTouchControls();
            // Карточку клавиш первого запуска (keysCard) прячет касание или щелчок где угодно, а игра их получает как обычно. Здесь, а
            // не в самой карточке: слушатель, добавленный после запуска, на телефоне касаний по игре не видит (setupTouchModeToggle).
            // 600 мс — чтобы карточку не сняло касание, которое пришлось на её появление
            const card = document.getElementById('_keys');
            if (card && performance.now() - card._at > 600) card._hide();
        }, { capture: true, passive: true });
        document.addEventListener('DOMContentLoaded', () => {
            if (document.getElementById('_sys_menu_container')) return;

            const style = document.createElement('style');
            style.textContent = `
                #_sys_menu_container, #_mob_ctrl { font-family: var(--mk-font); -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; }
                /* Игра — картинка, выделять на странице нечего. Без этого iOS на долгое касание
                   (палец держит джойстик) показывала лупу выделения текста. Поля ввода (имя
                   героя и т. п.) выделяются, как обычно */
                html, body { -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; -webkit-tap-highlight-color: transparent; }
                input, textarea, [contenteditable="true"] { -webkit-user-select: text; user-select: text; }
                #_sys_menu_container svg, #_mob_ctrl svg { fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }

                #_sys_menu_container { position: fixed; top: max(12px, env(safe-area-inset-top)); right: max(12px, env(safe-area-inset-right)); z-index: 2147483620; display: flex; flex-direction: column; align-items: flex-end; font-size: 14px; font-weight: 500; touch-action: manipulation; }
                #_sys_btn { width: 40px; height: 40px; padding: 0; border-radius: 50%; border: 1px solid var(--mk-line-pic); background: rgba(8,7,6,0.6); color: rgba(255,255,255,0.9); display: flex; align-items: center; justify-content: center; cursor: pointer; opacity: 0.8; transition: opacity .2s, background .2s; -webkit-backdrop-filter: blur(8px); backdrop-filter: blur(8px); }
                #_sys_btn svg { width: 20px; height: 20px; }
                @media (hover: none), (pointer: coarse) { #_sys_btn { width: 44px; height: 44px; } }
                #_sys_btn._open, #_sys_btn:hover { opacity: 1; background: rgba(8,7,6,0.7); }
                /* Читы остались включены с прошлого раза (чит-меню: __rpgCheatsBadge): золотая точка на шестерёнке и у пункта меню */
                #_sys_btn { position: relative; }
                #_sys_btn._cheats_on { opacity: 1; }
                #_sys_btn:focus-visible, ._sys_item:focus-visible { outline: 2px solid var(--mk-gold); outline-offset: -2px; }
                #_sys_btn._cheats_on::after { content: ''; position: absolute; top: 1px; right: 1px; width: 9px; height: 9px; border-radius: 50%; background: var(--mk-gold); box-shadow: 0 0 0 2px rgba(8,7,6,0.9); }
                ._sys_note { color: var(--mk-gold); }
                /* Ширина — по плиткам: четыре в ряд, подпись в две строки («Играть вместе») */
                #_sys_panel { display: none; width: 344px; margin-top: 8px; box-sizing: border-box; max-width: calc(100vw - 24px); max-height: calc(100vh - 80px); max-height: calc(100dvh - 80px); overflow-y: auto; overscroll-behavior: contain; -webkit-overflow-scrolling: touch; touch-action: pan-y; padding: 6px; scroll-padding-bottom: 56px; border-radius: var(--mk-radius-lg); background: var(--mk-bg-raise); border: 1px solid var(--mk-line-window); box-shadow: 0 12px 32px rgba(0,0,0,0.55); }
                #_sys_panel._open { display: block; }
                ._sys_item { display: flex; align-items: center; gap: 12px; width: 100%; min-height: 38px; padding: 0 10px; border: 0; border-radius: var(--mk-radius-sm); background: transparent; color: var(--mk-text); font: inherit; text-align: left; cursor: pointer; }
                /* Палец крупнее мыши: строка меню не ниже 44 px; лёжа на телефоне низкий экран ужимает их ниже (там своя причина) */
                @media (hover: none), (pointer: coarse) { ._sys_item { min-height: 44px; } }
                ._sys_item:active { background: var(--mk-gold-fill); color: var(--mk-gold-light); }
                ._sys_item:active ._sys_ico { color: var(--mk-gold-light); }
                ._sys_item._pad { background: var(--mk-gold-fill); box-shadow: inset 0 0 0 2px var(--mk-gold); }
                @media (hover: hover) { ._sys_item:hover { background: var(--mk-gold-fill); color: var(--mk-gold-light); } ._sys_item:hover ._sys_ico { color: var(--mk-gold-light); } }
                /* Значок светлый, золотой — при наведении и «включено»: как значки меню в шапке библиотеки (.header-menu-icon) */
                ._sys_ico { display: flex; flex-shrink: 0; color: var(--mk-text-dim); }
                ._sys_ico svg { width: 20px; height: 20px; }
                ._sys_label { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
                /* Клавиша — общая _mk_key (setupUiLook). На телефоне клавиатуры нет — не показываем */
                @media (hover: none), (pointer: coarse) { ._sys_key { display: none; } }
                /* Переключатель как .set-toggle в Настройках библиотеки: 44×24, золотая рамка, включённый — тёмное золото */
                ._sys_switch { position: relative; flex-shrink: 0; box-sizing: border-box; width: 44px; height: 24px; border-radius: var(--mk-radius-pill); background: rgba(255,255,255,0.12); border: 1px solid var(--mk-gold-line); transition: background .15s, border-color .15s; }
                ._sys_switch::after { content: ''; position: absolute; top: 2px; left: 2px; width: 18px; height: 18px; border-radius: 50%; background: var(--mk-text-dim); transition: transform .15s; }
                ._sys_item._on ._sys_switch { background: var(--mk-gold-dim); border-color: var(--mk-gold); }
                ._sys_item._on ._sys_switch::after { transform: translateX(20px); background: var(--mk-gold-light); }
                /* «Нажмите ещё раз, чтобы перезапустить» — опасное, общим красным библиотеки */
                ._sys_item._warn { color: var(--mk-danger); }
                ._sys_item._warn ._sys_ico { color: var(--mk-danger); }
                /* Тише остальных: «Ещё» и «Перезапустить» — нужны редко, а перезапуск ещё и теряет несохранённое */
                ._sys_quiet, ._sys_quiet ._sys_ico { color: var(--mk-text-dim); }
                /* Плитки — сеткой с тонкими золотыми линиями: линии — это фон сетки в щелях по 1 px, сами плитки непрозрачные.
                   Поэтому подсветка плитки — тенью внутрь, а не фоном: сквозь прозрачный фон проступили бы линии */
                ._sys_tiles { display: grid; gap: 1px; background: var(--mk-hair); border: 1px solid var(--mk-hair); border-radius: var(--mk-radius-sm); overflow: hidden; }
                ._sys_tile { position: relative; flex-direction: column; justify-content: flex-start; gap: 7px; min-height: 66px; padding: 12px 2px 8px; border-radius: 0; background: var(--mk-bg-raise); font-size: 12px; line-height: 1.2; text-align: center; }
                ._sys_tile ._sys_ico svg { width: 22px; height: 22px; }
                /* Слово длиннее клетки (узкий телефон, длинный перевод) переносится, а не вылезает за линии */
                ._sys_tile ._sys_label { flex: 0 0 auto; max-width: 100%; white-space: normal; overflow: visible; overflow-wrap: break-word; }
                ._sys_tile ._mk_key { position: absolute; top: 4px; right: 4px; min-width: 17px; height: 17px; padding: 0 3px; font-size: 10px; border-bottom-width: 1px; }
                ._sys_tile:active { background: var(--mk-bg-raise); box-shadow: inset 0 0 0 100px var(--mk-gold-fill); }
                @media (hover: hover) { ._sys_tile:hover { background: var(--mk-bg-raise); box-shadow: inset 0 0 0 100px var(--mk-gold-fill); } }
                ._sys_tile._pad { background: var(--mk-bg-raise); box-shadow: inset 0 0 0 2px var(--mk-gold), inset 0 0 0 100px var(--mk-gold-fill); }
                /* Включённая плитка — золотом и чертой снизу: переключателя у плитки нет */
                ._sys_tile._on, ._sys_tile._on ._sys_ico { color: var(--mk-gold-light); }
                ._sys_tile._on { box-shadow: inset 0 -2px 0 var(--mk-gold); }
                ._sys_h { padding: 10px 10px 4px; font-size: 12px; line-height: 1; color: var(--mk-text-dim); }
                /* «Ещё»: стрелка вниз, раскрыто — вверх */
                #_sys_more ._sys_ico svg { transform: rotate(180deg); }
                ._sys_fold._open #_sys_more ._sys_ico svg { transform: none; }
                /* Нижний ряд — выход, поровну на двоих. Взведённый перезапуск («Нажмите ещё раз…») занимает весь ряд: в половину не
                   влезает, а на узком телефоне переносится. Где :has() нет, он просто встаёт отдельной строкой. Ряд прилип к низу
                   панели (−6 px — её нижнее поле): с раскрытым «Ещё» выход уезжал за край, и его каждый раз приходилось искать */
                ._sys_foot { position: sticky; bottom: -6px; z-index: 1; display: flex; flex-wrap: wrap; gap: 4px; margin-top: 4px; padding-top: 4px; border-top: 1px solid var(--mk-hair); background: var(--mk-bg-raise); }
                ._sys_foot ._sys_item { flex: 1 1 0; width: auto; gap: 9px; justify-content: center; }
                ._sys_foot ._sys_label { flex: 0 1 auto; }
                ._sys_foot ._sys_item._warn { flex-basis: 100%; }
                ._sys_foot ._warn ._sys_label { white-space: normal; }
                ._sys_foot:has(._warn) ._sys_item:not(._warn) { display: none; }
                /* Лёжа на телефоне меню в одну колонку не влезает по высоте: плитки, «Ещё» и выход — слева, переключатели — справа.
                   Справа на Android восемь строк («На весь экран» и «Касания по игре» есть только там) — строки ниже, заголовки разделов
                   плотнее, и панель доходит почти до низа экрана: иначе последняя строка уходила под край и панель листалась */
                @media (max-height: 500px) and (min-width: 560px) {
                    #_sys_panel { width: 620px; max-height: calc(100vh - 68px); max-height: calc(100dvh - 68px); }
                    #_sys_panel._open { display: grid; grid-template-columns: 300px minmax(0, 1fr); grid-template-rows: max-content max-content 1fr; grid-template-areas: "tiles secs" "more secs" "foot secs"; column-gap: 10px; }
                    /* Строки слева — по содержимому (max-content): с auto высокая правая колонка сжимала их, раскрытое «Ещё»
                       наезжало на плитки, и панель не листалась */
                    ._sys_tiles { grid-area: tiles; align-self: start; }
                    ._sys_secs { grid-area: secs; padding-left: 10px; border-left: 1px solid var(--mk-hair); }
                    ._sys_fold { grid-area: more; }
                    ._sys_foot { grid-area: foot; align-self: end; }
                    ._sys_item { min-height: 32px; min-height: clamp(32px, calc((100dvh - 100px) / 8), 40px); }
                    /* Справа восемь строк (с «Текст сразу»): подписи разделов здесь — тонкая черта, а не строка текста. Строки не
                       мельчим — в них попадают пальцем. Слово остаётся для читалки экрана (font-size: 0, не display: none) */
                    ._sys_secs ._sys_h { height: 1px; padding: 0; margin: 6px 10px; font-size: 0; background: var(--mk-hair); }
                    ._sys_secs ._sys_h:first-child { height: 0; margin: 0; }
                    ._sys_tile { min-height: 58px; padding-top: 9px; gap: 5px; }
                }
                /* Совсем низкий экран (Galaxy S9+, iPhone SE лёжа — 320): строки по 32 всё равно не влезают — по 28, плитки ниже */
                @media (max-height: 340px) and (min-width: 560px) {
                    ._sys_item { min-height: 28px; }
                    ._sys_secs ._sys_h { margin: 4px 10px; }
                    ._sys_secs ._sys_h:first-child { margin: 0; }
                    ._sys_tile { min-height: 54px; padding-top: 7px; gap: 4px; }
                }

                /* Экранное управление. Единица --u — от короткой стороны экрана: на телефоне
                   кнопки не закрывают полэкрана, на планшете не теряются в углу */
                #_mob_ctrl { --u: clamp(38px, 10.5vmin, 58px); position: fixed; left: 0; right: 0; bottom: 0; height: 0; z-index: 2147483600; pointer-events: none; touch-action: none; }
                /* Без касаний управление гаснет, чтобы не закрывать текст диалогов; стоит на чёрном поле мимо картинки (_clear: телефон
                   стоя, игра 4:3 лёжа) — закрывать нечего, и кнопки остаются видны (так же у страницы XP, VX и VX Ace, .below).
                   Кнопка ⌨ — в ряду с ⚙ и не гаснет вместе с пультом. «Скрыть» и ряд под ⚙ (_row_top) на картинке не гаснут: их ищут глазами */
                #_stick, #_pad, #_keys_panel, #_btn_hide { opacity: 0.92; transition: opacity .4s; }
                #_mob_ctrl._idle :is(#_stick, #_pad, #_keys_panel) { opacity: 0.38; }
                #_mob_ctrl._idle._clear :is(#_stick, #_pad, #_btn_hide) { opacity: 0.7; }
                #_mob_ctrl._idle._row_top #_pad { opacity: 0.92; }
                #_mob_ctrl._idle._row_top #_pad ._btn:not(._mkbtn) { opacity: 0.41; }
                /* Светлое здесь — тоном подписи (--mk-text с прозрачностью), а не чистым белым: рядом с золотом он холодил */
                ._glass { background: rgba(8,7,6,0.3); border: 1.5px solid var(--mk-line-pic); color: var(--mk-text); -webkit-backdrop-filter: blur(6px); backdrop-filter: blur(6px); }

                /* Джойстик встаёт под палец в любом месте левого нижнего угла — целиться в
                   него не нужно. Когда касания идут в игру (или открыто чит-меню), угол
                   отдаём им, и джойстик работает только на своём месте */
                #_stick_zone { position: fixed; left: 0; bottom: 0; width: min(45vw, 440px); height: min(72vh, calc(100vh - 70px)); pointer-events: auto; touch-action: none; }
                #_mob_ctrl._zone_off #_stick_zone { pointer-events: none; }
                #_stick { position: fixed; left: calc(max(14px, env(safe-area-inset-left)) + 6px); bottom: calc(max(14px, env(safe-area-inset-bottom)) + 6px); width: calc(var(--u) * 2.35); height: calc(var(--u) * 2.35); border-radius: 50%; pointer-events: auto; touch-action: none; transition: transform .18s ease-out, opacity .4s; }
                #_stick._float { transition: opacity .1s; }
                ._stick_dir { position: absolute; width: 22%; height: 22%; color: rgba(232,223,200,0.4); transition: color .12s; }
                ._stick_dir svg { display: block; width: 100%; height: 100%; }
                ._stick_dir[data-dir="up"] { top: 3%; left: 39%; }
                ._stick_dir[data-dir="down"] { bottom: 3%; left: 39%; transform: rotate(180deg); }
                ._stick_dir[data-dir="left"] { left: 3%; top: 39%; transform: rotate(-90deg); }
                ._stick_dir[data-dir="right"] { right: 3%; top: 39%; transform: rotate(90deg); }
                ._stick_dir._on { color: var(--mk-text); }
                #_stick_knob { position: absolute; left: 29%; top: 29%; width: 42%; height: 42%; border-radius: 50%; background: rgba(232,223,200,0.18); border: 1.5px solid rgba(232,223,200,0.5); box-shadow: 0 2px 10px rgba(0,0,0,0.35); transition: transform .14s ease-out, background .12s, border-color .12s; }
                #_stick._drag #_stick_knob { transition: background .12s, border-color .12s; background: rgba(232,223,200,0.28); }
                /* Палец у самого края — бег */
                #_stick._run #_stick_knob { background: var(--mk-gold-line-strong); border-color: var(--mk-gold); }

                /* Справа — только то, что нужно всё время: Z, X и A дугой вокруг большого
                   пальца (Z — под ним, X — ниже и левее, A — выше и левее) и маленький
                   «Пропуск» над Z. Всё остальное — в полоске ⌨ */
                #_pad { position: fixed; right: calc(max(14px, env(safe-area-inset-right)) + 6px); bottom: calc(max(14px, env(safe-area-inset-bottom)) + 6px); width: calc(var(--u) * 2.45); height: calc(var(--u) * 2.85); pointer-events: none; }
                ._btn { position: absolute; padding: 0; border-radius: 50%; display: flex; align-items: center; justify-content: center; font: 600 calc(var(--u) * 0.42) var(--mk-font); pointer-events: auto; touch-action: none; transition: transform .08s, background .08s, opacity .4s; }
                ._btn._on { transform: scale(0.93); background: rgba(232,223,200,0.3); }
                #_btn_z { right: 0; bottom: calc(var(--u) * 0.55); width: calc(var(--u) * 1.25); height: calc(var(--u) * 1.25); border-color: rgba(232,223,200,0.42); }
                #_btn_x { right: calc(var(--u) * 1.375); bottom: calc(var(--u) * 0.05); width: calc(var(--u) * 1.05); height: calc(var(--u) * 1.05); font-size: calc(var(--u) * 0.36); }
                #_btn_a { right: calc(var(--u) * 1.305); bottom: calc(var(--u) * 1.52); width: calc(var(--u) * 0.95); height: calc(var(--u) * 0.95); font-size: calc(var(--u) * 0.34); }
                #_btn_skip { right: calc(var(--u) * 0.22); bottom: calc(var(--u) * 2.02); width: calc(var(--u) * 0.8); height: calc(var(--u) * 0.8); }
                #_btn_skip svg { width: 52%; height: 52%; }
                /* Маленькие кнопки: попасть можно и чуть мимо рисунка */
                #_btn_skip::after, #_btn_a::after, #_btn_x::after { content: ''; position: absolute; inset: -7px; border-radius: 50%; }
                /* A и X — от 45 px, но не в сторону Z: зазор между зонами прежний */
                #_btn_a::after { inset: -4px 0 -2px -6px; }
                #_btn_x::after { inset: -2px 0 -5px -5px; }
                /* «Момент» и «перемотка» — две кнопки Mimikin в один ряд над «Пропуском», подальше от A и Z, чтобы не нажать по ошибке; золотая
                   обводка отличает их от клавиш игры. Не меньше 44 px: на самом малом экране --u даёт 38. Появляются, когда есть сервер
                   моментов (setupSceneMarks). Плашка после «Момента» (shotToast) в полосе сбоку от картинки на 5 секунд занимает их место */
                ._btn[hidden] { display: none; }
                ._mkbtn { bottom: calc(var(--u) * 2.82 + 24px); width: max(44px, calc(var(--u) * 0.8)); height: max(44px, calc(var(--u) * 0.8)); border-color: var(--mk-gold-line-strong); color: var(--mk-gold-light); }
                #_btn_rewind { right: 0; }
                #_btn_moment { right: calc(max(44px, var(--u) * 0.8) + 16px); }
                ._mkbtn svg { width: 46%; height: 46%; }
                ._mkbtn ._cap { color: var(--mk-gold-muted); }
                /* Открыто меню ⚙ — из-под его края торчали бы половинки этих кнопок и подписи под X и Z */
                #_mob_ctrl:is(._toast_on, ._menu_on) #_pad ._mkbtn, #_mob_ctrl._menu_on ._cap { visibility: hidden; }
                ._cap { position: absolute; top: 100%; left: 50%; transform: translateX(-50%); margin-top: 2px; font-size: 12px; font-weight: 500; color: rgba(232,223,200,0.65); white-space: nowrap; pointer-events: none; transition: opacity .14s; }
                /* «Скрыть» — отдельно от всех, чтобы второпях не задеть соседа: стоя внизу посередине, вровень с X, под любым большим пальцем;
                   лёжа — слева над джойстиком. Не прячется ни под плашкой, ни под окном игры */
                #_btn_hide { position: fixed; left: calc(50% - 22px); bottom: calc(max(14px, env(safe-area-inset-bottom)) + 6px + var(--u) * 0.575 - 22px); width: 44px; height: 44px; -webkit-backdrop-filter: none; backdrop-filter: none; }
                @media (orientation: landscape) {
                    #_btn_hide { left: calc(max(14px, env(safe-area-inset-left)) + 6px + var(--u) * 1.175 - 22px); bottom: calc(max(14px, env(safe-area-inset-bottom)) + 6px + var(--u) * 2.35 + 28px); }
                }
                /* Лёжа, пульт на картинке (setupTouchControls, look): «скрыть», «момент» и «перемотка» — вторым рядом под ⚙, в сетке верхнего, без
                   подписей: внизу они лежали на ответах игры. Фон плотнее — иначе на светлой картинке значка не видно */
                #_mob_ctrl._row_top #_pad ._mkbtn, #_mob_ctrl._row_top:not(._hide_low) #_btn_hide { position: fixed; left: auto; bottom: auto; top: calc(max(12px, env(safe-area-inset-top)) + 52px); width: 44px; height: 44px; }
                #_mob_ctrl._row_top #_btn_rewind { right: max(12px, env(safe-area-inset-right)); }
                #_mob_ctrl._row_top #_btn_moment { right: calc(max(12px, env(safe-area-inset-right)) + 52px); }
                /* «Скрыть» над строкой меню игры (_hide_low, look) — на своём обычном месте лёжа, над джойстиком */
                #_mob_ctrl._row_top:not(._hide_low) #_btn_hide { right: calc(max(12px, env(safe-area-inset-right)) + 104px); }
                #_mob_ctrl._row_top ._mkbtn ._cap { display: none; }
                #_mob_ctrl._row_top ._mkbtn:not(._on), #_mob_ctrl._on_pic #_btn_hide { background: rgba(8,7,6,0.65); }
                /* Слова важнее кнопок: что под чем лежит, решает look. Джойстик не виден и касаний не берёт: палец в его углу — жест по
                   картинке, а водит по списку его зона, что под ним */
                #_mob_ctrl._on_pic._talk #_stick:not(._float), #_mob_ctrl._on_pic._talk ._cap { opacity: 0; pointer-events: none; }
                #_mob_ctrl._on_pic._pick :is(#_btn_a, #_btn_skip), #_mob_ctrl._under #_pad ._mkbtn { visibility: hidden; }
                /* Включённый переключатель видно издалека. У A свой класс: отпускание кнопок (releaseHeld) пропускает _latched, и зажатая
                   A осталась бы нажатой */
                ._btn._latched, ._btn._auto_on, #_btn_keys._latched, ._key._latched { background: rgba(232,223,200,0.9); color: var(--mk-bg-deep); border-color: transparent; }

                /* ⌨ — рядом с ⚙: нужна изредка, и место внизу у пальцев она не занимает */
                #_btn_keys { position: fixed; top: max(12px, env(safe-area-inset-top)); right: calc(max(12px, env(safe-area-inset-right)) + 52px); width: 44px; height: 44px; padding: 0; border-radius: 50%; display: flex; align-items: center; justify-content: center; pointer-events: auto; touch-action: none; background: rgba(8,7,6,0.6); opacity: 0.8; }
                #_btn_keys._latched { opacity: 1; }
                /* Под ⌨ строка меню игры (_keys_under, look) — касание ей. Полоска открыта — кнопка на месте: ею и закрывают */
                #_mob_ctrl._keys_under #_btn_keys:not(._latched) { visibility: hidden; }
                #_btn_keys svg { width: 20px; height: 20px; }

                /* Полоска ⌨ сверху по центру: бег, листание и клавиши этой игры. Вся
                   клавиатура — только по «A–Z» */
                #_keys_panel { position: fixed; top: calc(max(12px, env(safe-area-inset-top)) + 60px); left: var(--rpg-cx, 50%); transform: translateX(-50%); width: max-content; max-width: min(calc(var(--rpg-aw, 100vw) - 24px), 560px); display: none; padding: 5px; border-radius: var(--mk-radius-lg); background: rgba(8,7,6,0.88); border: 1px solid var(--mk-line-pic); box-shadow: 0 8px 24px rgba(0,0,0,0.45); pointer-events: auto; }
                #_keys_panel._open { display: block; }
                ._kb_quick { display: flex; flex-wrap: wrap; justify-content: center; gap: 4px; }
                ._kb_full { display: none; width: min(86vw, 340px); margin: 5px auto 0; padding-top: 5px; border-top: 1px solid var(--mk-hair); }
                #_keys_panel._abc ._kb_full { display: block; }
                ._kb_row { display: flex; gap: 3px; }
                ._kb_row + ._kb_row { margin-top: 3px; }
                ._key { height: 30px; min-width: 30px; padding: 0 9px; border-radius: var(--mk-radius-sm); display: flex; align-items: center; justify-content: center; gap: 4px; font: 600 12px var(--mk-font); white-space: nowrap; touch-action: none; }
                ._key svg { width: 15px; height: 15px; }
                ._key small { font-size: 10px; font-weight: 500; opacity: .7; }
                ._kb_row ._key { flex: 1 1 0; min-width: 0; padding: 0; }
                ._kb_row ._key._wide { flex-grow: 3; }
                ._key._on { background: rgba(232,223,200,0.3); }
                /* Телефон стоя: клавиши под подушечку пальца, клавиатура почти во всю ширину */
                @media (orientation: portrait) {
                    ._key { height: 36px; min-width: 36px; }
                    ._kb_full { width: min(94vw, 420px); max-width: 100%; }
                }
                /* Лёжа она вставала посреди картинки: здесь — у самого верха, слева от кнопок угла (⚙, ⌨, «Рядом» — 160 px) */
                @media (max-height: 500px) and (orientation: landscape) {
                    #_keys_panel { top: max(12px, env(safe-area-inset-top)); left: calc((100vw - 160px) / 2); max-width: min(calc(100vw - 184px), 560px); }
                }

                /* Играют с клавиатуры или геймпада — кнопки не нужны и только закрывают картинку */
                #_mob_ctrl._off { display: none !important; }
            `;
            document.head.appendChild(style);

            // --- Меню ⚙ ---
            const menu = document.createElement('div');
            menu.id = '_sys_menu_container';
            menu.innerHTML = `<button type="button" id="_sys_btn" aria-label="${T.settings}" title="${T.settings}">${icon('gear')}</button><div id="_sys_panel" role="menu"></div>`;
            document.body.appendChild(menu);
            const sysBtn = document.getElementById('_sys_btn');
            const sysPanel = document.getElementById('_sys_panel');
            onTap(sysBtn, () => (sysPanel.classList.contains('_open') ? closeMenu() : openMenu()));
            // Касания и прокрутка меню — не игре: иначе MV принял бы их за касание экрана,
            // а MZ отменял бы прокрутку колесом. mousedown без действия по умолчанию —
            // чтобы кнопка не забирала фокус: иначе пробел в игре снова нажимал бы её
            ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'mousedown', 'mousemove', 'mouseup',
             'touchstart', 'touchmove', 'touchend', 'touchcancel', 'wheel', 'click', 'contextmenu'].forEach(t => menu.addEventListener(t, (e) => {
                e.stopPropagation();
                if (t === 'contextmenu' || t === 'mousedown') e.preventDefault();
            }, { passive: !(t === 'contextmenu' || t === 'mousedown') }));
            // Esc закрывает открытое меню ⚙ и до игры не доходит: иначе вместе с ним открылось бы меню самой игры
            window.addEventListener('keydown', (e) => {
                if (e.key !== 'Escape' || !sysPanel.classList.contains('_open')) return;
                e.preventDefault();
                e.stopImmediatePropagation();
                closeMenu();
            }, true);

            addMenuItem({ id: '_sys_home', icon: 'home', label: T.home, onClick: toLibrary });

            // Перезапуск. В приложении с экрана «Домой» у Safari нет кнопки обновления,
            // и зависшую игру можно было только закрыть. Несохранённое пропадёт, поэтому
            // с подтверждением: первое нажатие меняет надпись, второе в течение 3 секунд
            // перезапускает. Красная строка встаёт под тот же палец, поэтому второе касание раньше
            // 0,6 с — это двойное касание, а не ответ: надпись ещё не прочли
            let armedAt = 0;
            addMenuItem({
                id: '_sys_restart', icon: 'restart', label: T.restart, short: T.restart_short, quiet: true,
                onClick: (el) => {
                    // «Взведён» — это сам пункт с новой надписью: меню при открытии рисуется
                    // заново, и старое первое нажатие не превращает новое в перезапуск
                    // Перезапускаем — меню закрывается, как у «В библиотеку» (и рамка снова показывает своё, rpg:menu)
                    if (el.classList.contains('_warn')) {
                        if (performance.now() - armedAt < 600) return true;
                        leaveGame(() => window.location.reload());
                        return false;
                    }
                    armedAt = performance.now();
                    const label = el.querySelector('._sys_label');
                    const was = label.textContent;   // в нижнем ряду — короткая «Перезапустить»
                    label.textContent = T.restart_confirm;
                    el.classList.add('_warn');
                    setTimeout(() => { label.textContent = was; el.classList.remove('_warn'); }, 3000);
                    return true;
                },
            });

            addMenuItem({ id: '_sys_turbo', icon: 'turbo', label: T.turbo, isOn: () => !!window.__rpgTurbo, onClick: () => setTurbo(!window.__rpgTurbo) });

            addMenuItem({
                id: '_sys_stretch', icon: 'stretch', label: T.stretch,
                isOn: () => !!(window.__rpgIsStretched && window.__rpgIsStretched()),
                onClick: () => window.__toggleRpgStretch && window.__toggleRpgStretch(),
            });
            // Сглаживание: «вкл» — плавно при дробном увеличении и чётко при целом,
            // «выкл» — всегда чёткие пиксели. Выбор запоминается (см. setupModernViewport)
            addMenuItem({
                id: '_sys_smooth', icon: 'smooth', label: T.smooth,
                isOn: () => !window.__rpgSmoothing || window.__rpgSmoothing() === 'auto',
                onClick: () => window.__toggleRpgSmoothing && window.__toggleRpgSmoothing(),
            });
            if (!IS_IOS) {
                const isFull = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
                // Полный экран мог включить страница библиотеки при запуске (запомненный выбор): для игры в рамке
                // fullscreenElement пуст, о нём родитель сообщает rpg:fs-state
                let parentFull = false;
                window.addEventListener('message', (e) => {
                    if (e.source !== window.parent || !e.data || e.data.type !== 'rpg:fs-state') return;
                    parentFull = !!e.data.on;
                    renderMenu();
                });
                // Выбор запоминает родитель (хранилище человека); сюда он приходит только с этого переключателя —
                // выход по Esc выбор не меняет, поэтому слать из fullscreenchange нельзя
                const tellParent = (on) => { try { window.parent.postMessage({ type: 'rpg:fullscreen', on }, '*'); } catch (err) { /* без рамки */ } };
                addMenuItem({
                    id: '_sys_fs', icon: 'fullscreen', label: T.fullscreen,
                    isOn: () => isFull() || parentFull,
                    onClick: () => {
                        const el = document.documentElement;
                        const on = !(isFull() || parentFull);
                        tellParent(on);
                        // Выключаем то, что держит страница, — родитель выйдет сам по rpg:fullscreen
                        if (!on && !isFull()) return;
                        const p = on ? (el.requestFullscreen || el.webkitRequestFullscreen).call(el) : (document.exitFullscreen || document.webkitExitFullscreen).call(document);
                        if (p && p.catch) p.catch(() => {});
                    },
                });
                document.addEventListener('fullscreenchange', renderMenu);
                document.addEventListener('webkitfullscreenchange', renderMenu);
            }

            if (HAS_TOUCH) setupTouchControls();
        });
    }

    // Экранное управление для телефона и планшета: джойстик слева, клавиши справа.
    // Кнопки подписаны клавишами клавиатуры — Z, X, A, — как их называют сами игры в
    // подсказках («Z — выбрать, X — меню, A — автотекст»). Нажать такую кнопку — то же,
    // что нажать клавишу, а что она значит, решает раскладка игры. Раньше были A и B,
    // которые слали пробел и Esc, — и в игре, где пробел прячет окно сообщения, «A»
    // прятала текст вместо «Далее». На экране только самое нужное; остальное — в полоске
    // ⌨: бег, листание и клавиши, которые плагины этой игры повесили на свои действия,
    // а вся клавиатура — по «A–Z»
    // Что значат клавиши, которые плагины вешают на свои действия: подписи на экранной панели (setupTouchControls) и в «Ранее в
    // игре» (ownGameKeys). Стандартные действия движка и инструменты разработчика — не клавиши игры
    const KEY_CAPTION = {
        messageAuto: T.cap_auto, AutoTextButton: T.cap_auto, auto_toggle: T.cap_auto, messageSkip: T.cap_skip,
        log: T.cap_log, backlog: T.cap_log, hakubox_history: T.cap_log, msgHide: T.cap_hide, hide: T.cap_hide,
    };
    const KEY_STANDARD = new Set(['ok', 'escape', 'cancel', 'shift', 'control', 'pageup', 'pagedown', 'up', 'down', 'left', 'right', 'menu', 'tab', 'debug']);
    const KEY_DEV_NAMES = new Set(['copy', 'messagedebug', 'languagereload']);

    function setupTouchControls() {
        // Клавиши, которые умеет нажимать экранное управление: код → [key, code]
        const KEYBOARD = {
            8: ['Backspace', 'Backspace'], 9: ['Tab', 'Tab'], 13: ['Enter', 'Enter'], 16: ['Shift', 'ShiftLeft'],
            17: ['Control', 'ControlLeft'], 18: ['Alt', 'AltLeft'], 27: ['Escape', 'Escape'], 32: [' ', 'Space'],
            33: ['PageUp', 'PageUp'], 34: ['PageDown', 'PageDown'], 35: ['End', 'End'], 36: ['Home', 'Home'],
            37: ['ArrowLeft', 'ArrowLeft'], 38: ['ArrowUp', 'ArrowUp'], 39: ['ArrowRight', 'ArrowRight'], 40: ['ArrowDown', 'ArrowDown'],
            45: ['Insert', 'Insert'], 46: ['Delete', 'Delete'],
        };
        for (let i = 0; i < 10; i++) KEYBOARD[48 + i] = [String(i), 'Digit' + i];
        for (let i = 0; i < 26; i++) { const c = String.fromCharCode(97 + i); KEYBOARD[65 + i] = [c, 'Key' + c.toUpperCase()]; }
        for (let i = 1; i <= 12; i++) KEYBOARD[111 + i] = ['F' + i, 'F' + i];
        const SHORT = { 8: '⌫', 9: 'Tab', 13: 'Enter', 16: 'Shift', 17: 'Ctrl', 18: 'Alt', 27: 'Esc', 32: 'Space', 33: 'PgUp', 34: 'PgDn', 35: 'End', 36: 'Home', 45: 'Ins', 46: 'Del' };
        const keyLabel = (kc) => SHORT[kc] || KEYBOARD[kc][0].toUpperCase();
        const mapper = () => (typeof Input !== 'undefined' && Input.keyMapper) || {};

        function sendPhys(kc, isDown) {
            const k = KEYBOARD[kc];
            if (!k) return;
            const ev = new KeyboardEvent(isDown ? 'keydown' : 'keyup', { bubbles: true, cancelable: true, key: k[0], code: k[1] });
            Object.defineProperty(ev, 'keyCode', { get: () => kc });
            Object.defineProperty(ev, 'which', { get: () => kc });
            document.dispatchEvent(ev);
        }
        function setState(name, isDown) {
            if (typeof Input === 'undefined') return;
            if (Input._currentState) Input._currentState[name] = isDown;
            if (Input.currentState) Input.currentState[name] = isDown;
        }

        // «Бег», «Пропуск» и листание — действия, а не клавиши. Жмём ту клавишу, которая
        // в этой игре значит это действие. Своя занята чужим (в Ashen Crown Ctrl
        // листает страницы) — не жмём ничего, а сообщаем движку действие напрямую. «Пропуск» клавиши игры не жмёт вовсе: на Ctrl у неё
        // бывает своё (в одной он прячет окно текста, в другой включает её пропуск, и отпустить его нечем) — в состоянии
        // движка он под именем, которого игра не знает; листает setupTextSkip
        const ACTIONS = { dash: ['shift', 16], skip: ['rpgSkip'], pageup: ['pageup', 81, 33], pagedown: ['pagedown', 87, 34] };
        const actionAs = {};          // чем нажали — тем и отпускаем
        const actHeld = new Set();    // зажатые действия
        const physHeld = new Set();   // зажатые клавиши
        const latched = new Set();    // включённые переключатели «Бег» и «Пропуск»
        function sendAction(act, isDown) {
            const [name, ...codes] = ACTIONS[act];
            if (isDown) {
                const map = mapper();
                const kc = codes.find(c => map[c] === name);
                actionAs[act] = kc ? { kc } : { state: name, kc: map[codes[0]] === undefined ? codes[0] : 0 };
                actHeld.add(act);
            } else actHeld.delete(act);
            const how = actionAs[act];
            if (!how) return;
            if (how.state) setState(how.state, isDown);
            if (how.kc) sendPhys(how.kc, isDown);
            if (!isDown) delete actionAs[act];
        }
        // Стрелка — это стрелка. Если игра её никуда не привязала, направление — движку напрямую
        const DIRS = { up: 38, down: 40, left: 37, right: 39 };
        function sendDir(dir, isDown) {
            if (mapper()[DIRS[dir]] === undefined) setState(dir, isDown);
            sendPhys(DIRS[dir], isDown);
        }

        const root = document.createElement('div');
        root.id = '_mob_ctrl';
        root.innerHTML = `
            <div id="_stick_zone"></div>
            <div id="_stick" class="_glass" role="application" aria-label="${T.stick}">
                ${['up', 'down', 'left', 'right'].map(d => `<i class="_stick_dir" data-dir="${d}">${icon('chevron')}</i>`).join('')}
                <div id="_stick_knob"></div>
            </div>
            <button type="button" id="_btn_hide" class="_btn _glass _mkbtn" aria-label="${T.hide}">${icon('hide')}<span class="_cap">${T.pad_hide}</span></button>
            <div id="_pad">
                <button type="button" id="_btn_skip" class="_btn _glass" data-act="skip" data-latch="1" aria-label="${T.skip_hint}">${icon('skip')}</button>
                <button type="button" id="_btn_a" class="_btn _glass" data-kc="65" aria-label="${T.a_hint}">A<span class="_cap"></span></button>
                <button type="button" id="_btn_x" class="_btn _glass" data-kc="88" aria-label="${T.back_hint}">X<span class="_cap">${T.back}</span></button>
                <button type="button" id="_btn_z" class="_btn _glass" data-kc="90" aria-label="${T.ok_hint}">Z<span class="_cap">${T.ok}</span></button>
                <button type="button" id="_btn_moment" class="_btn _glass _mkbtn" hidden aria-label="${T.shot}">${icon('star')}<span class="_cap">${T.pad_moment}</span></button>
                <button type="button" id="_btn_rewind" class="_btn _glass _mkbtn" hidden aria-label="${T.rewind}">${icon('rewind')}<span class="_cap">${T.pad_rewind}</span></button>
            </div>
            <button type="button" id="_btn_keys" class="_glass" aria-label="${T.keys}">${icon('keys')}</button>
            <div id="_keys_panel" role="dialog" aria-label="${T.keys}"></div>`;
        document.body.appendChild(root);

        // Касания по управлению — не игре: иначе MV увидел бы их как касание экрана. И не iOS:
        // долгое касание (палец держит джойстик) она начинала как выделение текста и
        // показывала лупу. Фон полоски клавиш — исключение, его можно листать
        ['touchstart', 'touchmove', 'touchend', 'touchcancel', 'pointerdown', 'pointermove', 'pointerup', 'mousedown', 'mousemove', 'mouseup', 'click', 'contextmenu'].forEach(t => {
            root.addEventListener(t, (e) => {
                e.stopPropagation();
                if (t === 'contextmenu') e.preventDefault();
                if (t === 'touchstart' && !(e.target.closest('#_keys_panel') && !e.target.closest('._key'))) e.preventDefault();
            }, { passive: false });
        });

        // Без касаний управление гаснет — меньше закрывает текст
        let idleTimer = 0;
        const wake = () => { root.classList.remove('_idle'); clearTimeout(idleTimer); };
        const sleepSoon = () => {
            clearTimeout(idleTimer);
            idleTimer = setTimeout(() => { if (!actHeld.size && !physHeld.size && stickId === null) root.classList.add('_idle'); }, 3500);
        };

        // --- Джойстик ---
        const zone = document.getElementById('_stick_zone');
        const stick = document.getElementById('_stick');
        const knob = document.getElementById('_stick_knob');
        const dirEls = {};
        stick.querySelectorAll('._stick_dir').forEach(el => { dirEls[el.dataset.dir] = el; });
        let stickId = null, stickDir = null, origin = null, running = false;
        sleepSoon();

        // Ось меняется, только когда другая явно перевешивает: у диагонали направление
        // иначе дрожало бы между двумя, и герой шёл бы рывками
        function pickDir(dx, dy, current) {
            const ax = Math.abs(dx), ay = Math.abs(dy);
            const horiz = dx > 0 ? 'right' : 'left', vert = dy > 0 ? 'down' : 'up';
            if (current === horiz) return ay > ax * 1.25 ? vert : horiz;
            if (current === vert) return ax > ay * 1.25 ? horiz : vert;
            return ax >= ay ? horiz : vert;
        }
        function setStickDir(dir) {
            if (dir === stickDir) return;
            if (stickDir) { sendDir(stickDir, false); dirEls[stickDir].classList.remove('_on'); }
            stickDir = dir;
            if (dir) { sendDir(dir, true); dirEls[dir].classList.add('_on'); }
        }
        // Палец у самого края — бег, как на джойстиках в мобильных играх. Только на карте
        // и если игра и так не бежит: при «всегда бегом» в её настройках Shift, наоборот,
        // переводит героя на шаг
        function setRun(on) {
            if (on) {
                const onMap = typeof Scene_Map !== 'undefined' && typeof SceneManager !== 'undefined' && SceneManager._scene instanceof Scene_Map;
                const always = typeof ConfigManager !== 'undefined' && ConfigManager.alwaysDash;
                if (!onMap || always || latched.has('dash')) on = false;
            }
            if (on === running) return;
            running = on;
            stick.classList.toggle('_run', on);
            if (!latched.has('dash')) sendAction('dash', on);
        }
        let tap = null;   // короткое касание: стрелка на джойстике — шаг, список игры под невидимой зоной — выбор строки
        function moveStick(e) {
            const radius = stick.offsetWidth / 2;
            const dx = e.clientX - origin.x, dy = e.clientY - origin.y;
            const dist = Math.hypot(dx, dy), travel = radius * 0.42;
            // Дрогнул — ещё касание: сдвиг — то, от чего уже есть направление (мёртвая зона ниже)
            if (tap && dist >= radius * 0.22) tap.moved = true;
            const k = dist > travel ? travel / dist : 1;
            knob.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
            // Мёртвая зона в центре: палец, просто лежащий на джойстике, героя не двигает
            const dir = dist < radius * 0.22 ? null : pickDir(dx, dy, stickDir);
            setStickDir(dir);
            setRun(!!dir && dist > radius * (running ? 0.62 : 0.8));
        }
        function startStick(e) {
            if (stickId !== null || talking()) return;
            e.preventDefault();
            stickId = e.pointerId;
            try { e.currentTarget.setPointerCapture(e.pointerId); } catch (_) {}
            // Место джойстика без сдвига: offset* не видят transform
            const r = stick.offsetWidth / 2;
            const rest = { x: stick.offsetLeft + r, y: stick.offsetTop + r };
            // Направление считается от места, куда лёг палец: касание всегда начинается с
            // покоя, и куда потянул — туда и пошёл. Раньше касание внутри джойстика считалось
            // от его середины, а у края экрана — от сдвинутой середины: палец, лёгший на
            // нижний край, сразу вёл героя вниз, и пойти вверх было трудно
            origin = { x: e.clientX, y: e.clientY };
            // Рисуем джойстик под пальцем, но целиком на экране
            const base = { x: Math.min(Math.max(origin.x, r + 4), innerWidth - r - 4), y: Math.min(Math.max(origin.y, r + 4), innerHeight - r - 4) };
            stick.classList.add('_float', '_drag');
            stick.style.transform = `translate(${base.x - rest.x}px, ${base.y - rest.y}px)`;
            // Короткое касание стрелки на джойстике — один шаг, как кнопкой крестовины:
            // так удобно листать меню по одному пункту
            const fx = e.clientX - rest.x, fy = e.clientY - rest.y, fd = Math.hypot(fx, fy);
            // Не виден (реплика на полной картинке) — стрелок под пальцем нет: касание слов сдвигало бы выбор
            const seen = !(root.classList.contains('_on_pic') && root.classList.contains('_talk'));
            tap = { dir: seen && fd <= r && fd > r * 0.5 ? pickDir(fx, fy, null) : null, at: performance.now(), moved: false };
            wake();
            moveStick(e);
        }
        function stepOnce(dir) {
            sendDir(dir, true);
            dirEls[dir].classList.add('_on');
            setTimeout(() => { if (stickDir !== dir) { sendDir(dir, false); dirEls[dir].classList.remove('_on'); } }, 90);
        }
        function releaseStick(e) {
            const t = tap;
            tap = null;
            stickId = null;
            stick.classList.remove('_float', '_drag');
            stick.style.transform = '';
            knob.style.transform = '';
            setStickDir(null);
            setRun(false);
            // Стрелка — короткое касание; в строку списка целятся дольше
            if (!e || !t || t.moved || performance.now() - t.at >= (t.dir ? 300 : 600)) return;
            if (t.dir) stepOnce(t.dir);
            // «Атака» или пункт меню у левого края: игрок касается строки, а не джойстика. Второй палец — это «скрыть»
            else if (window.__rpgTapGame && !window.__rpgMulti && (window.__rpgMultiAt || 0) < t.at) window.__rpgTapGame(e);
        }
        [zone, stick].forEach(el => {
            el.addEventListener('pointerdown', startStick, { passive: false });
            el.addEventListener('pointermove', (e) => { if (e.pointerId === stickId) { e.preventDefault(); moveStick(e); } }, { passive: false });
            ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(t => el.addEventListener(t, (e) => {
                if (e.pointerId !== stickId) return;
                releaseStick(t === 'pointerup' ? e : null);
                sleepSoon();
            }));
        });

        // --- Кнопки и клавиши ---
        function bindButton(btn) {
            const kc = +btn.dataset.kc || 0, act = btn.dataset.act, latch = btn.dataset.latch === '1';
            const send = (isDown) => {
                if (!kc) return sendAction(act, isDown);
                if (isDown) physHeld.add(kc); else physHeld.delete(kc);
                sendPhys(kc, isDown);
            };
            btn.addEventListener('pointerdown', (e) => {
                e.preventDefault();
                wake();
                if (latch) {
                    // Держать «Пропуск» или «Бег» пальцем неудобно — большой палец нужен
                    // на Z. Поэтому они включаются касанием и выключаются следующим
                    const on = !latched.has(act);
                    if (on) latched.add(act); else latched.delete(act);
                    btn.classList.toggle('_latched', on);
                    // Бег от джойстика теперь держит переключатель
                    if (act === 'dash') { running = false; stick.classList.remove('_run'); }
                    send(on);
                    btn.classList.add('_on');
                    setTimeout(() => btn.classList.remove('_on'), 120);
                    sleepSoon();
                    return;
                }
                if (btn._pid != null) return;
                btn._pid = e.pointerId;
                try { btn.setPointerCapture(e.pointerId); } catch (_) {}
                btn.classList.add('_on');
                send(true);
            }, { passive: false });
            if (latch) return;
            ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(t => btn.addEventListener(t, (e) => {
                if (e.pointerId !== btn._pid) return;
                btn._pid = null;
                btn.classList.remove('_on');
                send(false);
                sleepSoon();
            }));
        }
        root.querySelectorAll('#_pad [data-kc], #_pad [data-act]').forEach(bindButton);
        // Кнопки Mimikin (моменты, перемотка) — свои обработчики: клавиши игре они не шлют. Дело делает setupSceneMarks через
        // window.__rpgMarkPad. «Перемотка» держится, как ⌫: открыть и идти назад, пока палец на кнопке
        document.getElementById('_btn_moment').addEventListener('pointerdown', (e) => {
            e.preventDefault();
            wake();
            if (window.__rpgMarkPad) window.__rpgMarkPad.shot();
            sleepSoon();
        }, { passive: false });
        // «Скрыть» — по нажатию, а не по отпусканию: ждать нечего. Возвращает касание тёмного экрана (setupPanic)
        const hideBtn = document.getElementById('_btn_hide');
        hideBtn.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            // Второе касание второпях по «Играть отсюда» или «Играть» приходилось уже на «скрыть», и экран гас
            if (performance.now() - freeAt < 400) return;
            wake();
            if (window.__rpgPanic) window.__rpgPanic.set(true);
            sleepSoon();
        }, { passive: false });
        const rewindBtn = document.getElementById('_btn_rewind');
        rewindBtn.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            wake();
            if (rewindBtn._pid != null || !window.__rpgMarkPad) return;
            rewindBtn._pid = e.pointerId;
            try { rewindBtn.setPointerCapture(e.pointerId); } catch (_) {}
            rewindBtn.classList.add('_on');
            window.__rpgMarkPad.rewindDown();
        }, { passive: false });
        ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(t => rewindBtn.addEventListener(t, (e) => {
            if (e.pointerId !== rewindBtn._pid) return;
            rewindBtn._pid = null;
            rewindBtn.classList.remove('_on');
            if (window.__rpgMarkPad) window.__rpgMarkPad.rewindUp();
            sleepSoon();
        }));
        // Пульт собрался позже, чем setupSceneMarks поставил мост, — кнопки показываем сами
        if (window.__rpgMarkPad) { document.getElementById('_btn_moment').hidden = false; rewindBtn.hidden = false; window.__rpgRefit(); }

        // --- Панель остальных клавиш ---
        // Что значат клавиши, которые плагины вешают на свои действия, — для подписей (KEY_CAPTION, общие с «Ранее в игре»)
        const CAPTION = KEY_CAPTION;
        const STANDARD = KEY_STANDARD;
        const DEV_NAMES = KEY_DEV_NAMES;
        // Какие кнопки игра спрашивает у движка: так видно, что клавиша ей правда нужна
        const asked = new Set();
        const hookAsk = () => {
            if (typeof Input === 'undefined') return;
            for (const fn of ['isPressed', 'isTriggered', 'isRepeated', 'isLongPressed']) {
                const orig = Input[fn];
                if (typeof orig !== 'function' || orig.__rpgAsk) continue;
                Input[fn] = function(name) { asked.add(name); return orig.apply(this, arguments); };
                Input[fn].__rpgAsk = true;
            }
        };
        hookAsk();
        const askTimer = setInterval(hookAsk, 500);
        setTimeout(() => clearInterval(askTimer), 30000);
        // ...и какие проверяют её события (условие «Кнопка нажата»)
        function eventButtons() {
            const out = new Set();
            const scan = (list) => { for (const c of list || []) if (c && c.code === 111 && c.parameters && c.parameters[0] === 11) out.add(c.parameters[1]); };
            try { (window.$dataCommonEvents || []).forEach(ce => ce && scan(ce.list)); } catch (_) {}
            try { ((window.$dataMap && window.$dataMap.events) || []).forEach(ev => ev && (ev.pages || []).forEach(p => scan(p.list))); } catch (_) {}
            return out;
        }
        function gameKeys() {
            const map = mapper(), used = eventButtons();
            asked.forEach(n => used.add(n));
            const out = [];
            for (const code of Object.keys(map)) {
                const kc = +code, name = map[code];
                if (!KEYBOARD[kc] || !name || kc === 90 || kc === 88 || kc === 65) continue;   // Z, X и A и так на экране
                if (STANDARD.has(name) || DEV_NAMES.has(name)) continue;
                // Плагины «всей клавиатуры» вешают буквы и цифры на все клавиши подряд — такие
                // берём, только если игра их спрашивает или клавиша названа сама собой (R → 'R')
                if (name.length === 1 && name !== String.fromCharCode(kc) && !used.has(name)) continue;
                out.push({ kc, caption: CAPTION[name] || '' });
            }
            // Tab у движка есть всегда, но на экране его нет — показываем, если игра его спрашивает
            if (map[9] === 'tab' && used.has('tab')) out.push({ kc: 9, caption: '' });
            return out.sort((a, b) => a.kc - b.kc);
        }
        // Вся клавиатура — привычными рядами, как на телефонной клавиатуре. Листание —
        // в полоске кнопками ‹ ›, а Home, End и прочие редкие клавиши игры, которым они
        // нужны, покажутся среди её клавиш
        const QWERTY = [
            [...'1234567890'].map(c => c.charCodeAt(0)),
            [...'QWERTYUIOP'].map(c => c.charCodeAt(0)),
            [...'ASDFGHJKL'].map(c => c.charCodeAt(0)).concat(8),
            [...'ZXCVBNM'].map(c => c.charCodeAt(0)).concat(32),
            [9, 27, 13, 16, 17, 18],
        ];
        const keyBtn = (kc, cap) => `<button type="button" class="_key _glass${kc === 32 ? ' _wide' : ''}" data-kc="${kc}">${keyLabel(kc)}${cap ? `<small>${cap}</small>` : ''}</button>`;
        const actBtn = (act, label, hint, latch) => `<button type="button" class="_key _glass${latched.has(act) ? ' _latched' : ''}" data-act="${act}"${latch ? ' data-latch="1"' : ''} aria-label="${hint}">${label}</button>`;
        const panel = document.getElementById('_keys_panel');
        const keysBtn = document.getElementById('_btn_keys');
        function setPanel(open) {
            if (open) {
                panel.innerHTML = `<div class="_kb_quick">`
                    + actBtn('dash', T.dash, T.dash_hint, true) + actBtn('pageup', icon('prev'), T.prev) + actBtn('pagedown', icon('next'), T.next)
                    + gameKeys().map(g => keyBtn(g.kc, g.caption)).join('')
                    + `<button type="button" class="_key _glass _kb_toggle" aria-label="${T.keys_abc}">A–Z</button></div>`
                    + `<div class="_kb_full">${QWERTY.map(row => `<div class="_kb_row">${row.map(kc => keyBtn(kc)).join('')}</div>`).join('')}</div>`;
                panel.querySelectorAll('[data-kc], [data-act]').forEach(bindButton);
                // Раскрытая клавиатура запоминается для игры: кому она нужна, тому нужна всегда
                const abc = panel.querySelector('._kb_toggle');
                const setAbc = (on) => { panel.classList.toggle('_abc', on); abc.classList.toggle('_latched', on); };
                setAbc(!!gameSettings.get('abc'));
                abc.addEventListener('pointerdown', (e) => { e.preventDefault(); const on = !panel.classList.contains('_abc'); setAbc(on); gameSettings.set('abc', on); }, { passive: false });
            }
            panel.classList.toggle('_open', open);
            keysBtn.classList.toggle('_latched', open);
            // Строка, что уже на экране, — под полоску или обратно наверх
            stackCol();
        }
        shutKeysPanel = () => setPanel(false);
        keysBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); wake(); setPanel(!panel.classList.contains('_open')); sleepSoon(); }, { passive: false });

        // Подписи под кнопками — по раскладке игры и сцене: на карте X открывает меню
        const btnA = root.querySelector('#_btn_a'), capA = btnA.querySelector('._cap'), capX = root.querySelector('#_btn_x ._cap');
        function captions() {
            const onMap = typeof Scene_Map !== 'undefined' && typeof SceneManager !== 'undefined' && SceneManager._scene instanceof Scene_Map;
            // A без своего дела в игре — наш авто-текст (setupTextSkip): подпись, и кнопка горит, пока он включён
            const auto = freeKey(65);
            const x = onMap ? T.menu : T.back, a = CAPTION[mapper()[65]] || (auto ? T.cap_auto : ''), name = auto ? T.auto : T.a_hint;
            if (capX.textContent !== x) capX.textContent = x;
            if (capA.textContent !== a) capA.textContent = a;
            if (btnA.getAttribute('aria-label') !== name) btnA.setAttribute('aria-label', name);
            btnA.classList.toggle('_auto_on', auto && !!window.__rpgAuto && window.__rpgAuto());
        }
        btnA.addEventListener('pointerup', captions);
        // Кнопки лежат на картинке игры? Пересчёт здесь же, а не по событиям: картинку двигают поворот, «Растянуть», щипок, панели
        function overPicture() {
            const canvas = (typeof Graphics !== 'undefined' && Graphics._canvas) || document.querySelector('canvas');
            const p = canvas && canvas.getBoundingClientRect();
            if (!p || !p.width) return true;
            return [stick, ...root.querySelectorAll('._btn')].some((el) => {
                const r = el.getBoundingClientRect();
                return r.width > 0 && r.right > p.left && r.left < p.right && r.bottom > p.top && r.top < p.bottom;
            });
        }
        // Пульт на картинке игры (_on_pic: «Растянуть», широкая игра, узкий экран лёжа): слова важнее кнопок. Лёжа «скрыть», «момент» и
        // «перемотка» стоят под ⚙ (_row_top). Идёт реплика или под джойстиком список («Атака», «Навыки») — джойстика и подписей не видно
        // (_talk). Выбирают или список под A и » — нет и их (_pick). Под «моментом» и «перемоткой» окно игры (реплика сверху, восемь
        // ответов; стоя — сама реплика, и когда на картинке один этот ряд) — уступают и они (_under). Под «скрыть» строка списка (меню
        // игры справа — обычное место у MZ) — палец попадал в неё, и игра гасла: кнопка уходит на место над джойстиком (_hide_low), если
        // там список её не ждёт. ⌨ над такой строкой уступает место (_keys_under). Z, X и «скрыть» видны всегда.
        // Событий об окнах у движка нет — смотрим сами, чаще подписей: между репликой и ответом доли секунды
        const pad = document.getElementById('_pad'), apart = ['_btn_a', '_btn_skip'].map((id) => document.getElementById(id));
        const pair = [document.getElementById('_btn_moment'), rewindBtn];
        const KEEP_MS = 350;   // между двумя репликами окна закрыты: без запаса кнопки мигали бы после каждой
        const kept = {};
        const mark = (cls, on, now) => {
            if (on) kept[cls] = now + KEEP_MS;
            root.classList.toggle(cls, now < (kept[cls] || 0));
        };
        const meets = (a, b, by = 4) => a.right > b.left + by && a.left < b.right - by && a.bottom > b.top + by && a.top < b.bottom - by;
        let rowWas = -1;   // первый раз рамке говорим и «ряда нет»: в ней могла остаться прошлая страница игры
        function look() {
            // Пульта на экране нет (клавиатура, геймпад, «Картинка без текста», открыта панель) — мерить нечего, и ряда под ⚙ тоже
            const canvas = stick.offsetWidth > 0 && getComputedStyle(root).visibility !== 'hidden' ? (typeof Graphics !== 'undefined' && Graphics._canvas) || document.querySelector('canvas') : null;
            const p = canvas && canvas.getBoundingClientRect();
            let row = 0;
            if (p && p.width) {
                // Место джойстика в покое: offset* не видят сдвига под палец
                const rest = { left: stick.offsetLeft, top: stick.offsetTop, right: stick.offsetLeft + stick.offsetWidth, bottom: stick.offsetTop + stick.offsetHeight };
                const onPic = [pad.getBoundingClientRect(), rest].some((r) => meets(r, p));
                const top = onPic && innerWidth > innerHeight;
                root.classList.toggle('_on_pic', onPic);
                const turned = root.classList.contains('_row_top') !== top;
                root.classList.toggle('_row_top', top);
                // Повернули стоя: ряд только что вернулся вниз, а картинка держится над ним (padLift)
                if (turned) window.__rpgRefit();
                if (top) row = Math.round(innerWidth - hideSlot().left);
                // Невысокий экран стоя (браузер с полосами): пульт под картинкой, а ряд над ним достаёт до реплики. Уступает, когда та
                // заходит на полкнопки и больше; задела краем — пусть стоит
                const low = !onPic && pair.some((el) => meets(el.getBoundingClientRect(), p, 22));
                let talk = false, pick = false, text = null, lists = [];
                if (onPic || low) try {
                    const scene = SceneManager._scene, kx = p.width / canvas.width, ky = p.height / canvas.height;
                    // Окно на экране, без рамки. Место — суммой по родителям, как у касаний (hitsNative)
                    const box = (w) => {
                        let x = 0, y = 0;
                        for (let n = w; n; n = n.parent) { if (n.visible === false) return null; x += n.x || 0; y += n.y || 0; }
                        const q = w.padding || 0;
                        return w.openness > 0 ? { left: p.left + (x + q) * kx, top: p.top + (y + q) * ky, right: p.left + (x + w.width - q) * kx, bottom: p.top + (y + w.height - q) * ky } : null;
                    };
                    talk = $gameMessage.isBusy();
                    text = talk && scene._messageWindow ? box(scene._messageWindow) : null;
                    // Список, по которому сейчас водят. На карте без реплики не ищем: плагины держат там свои окна, и они ничего не спрашивают
                    if (talk || !(scene instanceof Scene_Map)) lists = scene._windowLayer.children.filter((w) => w instanceof Window_Selectable && w.active).map(box).filter(Boolean);
                    pick = talk && lists.length > 0 && ($gameMessage.isChoice() || $gameMessage.isNumberInput() || $gameMessage.isItemChoice());
                } catch (e) { /* движок ещё не загружен или окна у игры свои — пульт как всегда */ }
                const under = (els, boxes) => els.some((el) => { const r = el.getBoundingClientRect(); return boxes.some((b) => b && meets(r, b, low ? 22 : 4)); });
                const now = performance.now();
                mark('_talk', talk || lists.some((b) => meets(rest, b)), now);
                mark('_pick', pick || under(apart, lists), now);
                mark('_under', under(pair, [text, ...lists]), now);
                const mid = (rest.left + rest.right) / 2;
                const over = (r) => lists.some((b) => meets(r, b));
                mark('_keys_under', top && over(keysBtn.getBoundingClientRect()), now);
                mark('_hide_low', top && over(hideSlot()) && !over({ left: mid - 22, right: mid + 22, top: rest.top - 72, bottom: rest.top - 28 }), now);
            }
            // Ряд под ⚙ появился или ушёл: сообщения встают ниже него, плашка после P — слева, а значок «Вместе» и приглашение
            // (GameFrame) — левее. row — сколько точек от правого края он занял
            if (row === rowWas) return;
            rowWas = row;
            if (window.__rpgToastFollow) window.__rpgToastFollow();
            if (window.__rpgGoalPlace) window.__rpgGoalPlace();
            stackCol();
            if (FRAMED) try { window.parent.postMessage({ type: 'rpg:pad-row', right: row }, '*'); } catch (e) { /* без рамки */ }
        }
        look();
        setInterval(look, 100);
        setInterval(() => {
            captions();
            root.classList.toggle('_clear', !overPicture());
            // Касания идут в игру, открыто чит-меню или игра поставила в этот угол свои поля и
            // кнопки — угол экрана не забираем под джойстик. Раньше кнопка OK в окне пароля
            // (игра с паролем) попадала под него и не нажималась. Главная — мышь (ноутбук с сенсорным экраном) — тоже: невидимая зона
            // глушила и мышь, и касания левой части картинки
            root.classList.toggle('_zone_off', !TOUCH_FIRST || !!window.__rpgTouchEnabled || !!window.__rpgCheatsOpen || gameControlsOver(zone));
        }, 400);
        function gameControlsOver(area) {
            const z = area.getBoundingClientRect();
            if (!z.width) return false;
            for (const el of document.querySelectorAll(GAME_CONTROLS)) {
                if (!isGameControl(el)) continue;
                const r = el.getBoundingClientRect();
                if (r.width && r.height && r.right > z.left && r.left < z.right && r.bottom > z.top && r.top < z.bottom && getComputedStyle(el).visibility !== 'hidden') return true;
            }
            return false;
        }

        // Свернули игру или заблокировали экран — отпускаем всё, что было зажато, иначе
        // герой продолжил бы идти. Движок при потере фокуса сбрасывает свои клавиши, так
        // что включённые «Бег» и «Пропуск» по возвращении нажимаем заново
        function releaseHeld() {
            releaseStick();
            root.querySelectorAll('[data-kc], [data-act]').forEach(b => { if (!b.classList.contains('_latched')) { b.classList.remove('_on'); b._pid = null; } });
            for (const kc of [...physHeld]) { physHeld.delete(kc); sendPhys(kc, false); }
            for (const act of [...actHeld]) if (!latched.has(act)) sendAction(act, false);
        }
        const restoreLatched = () => { for (const act of latched) sendAction(act, true); };
        // Наши окна (плёнка, «Скрыть», читы) при закрытии сбрасывают клавиши движка (Input.clear) — с ними и включённые
        // «Пропуск» и «Бег»: кнопка горела, а текст больше не пропускался. Они зовут это после сброса
        window.__rpgRelatch = restoreLatched;
        window.__rpgAction = sendAction;
        document.addEventListener('visibilitychange', () => { if (document.hidden) releaseHeld(); else restoreLatched(); });
        window.addEventListener('blur', releaseHeld);
        window.addEventListener('focus', restoreLatched);

        // Кнопки — по тому, чем играют: коснулись экрана — есть, нажали настоящую клавишу или
        // кнопку геймпада — спрятаны и не закрывают картинку (планшет с клавиатурой, геймпад).
        // Там, где основной ввод — мышь (ноутбук с сенсором, планшет с тачпадом), сначала спрятаны
        function setShown(on) {
            if (root.classList.contains('_off') !== on) return;
            if (!on) { releaseHeld(); setPanel(false); }
            root.classList.toggle('_off', !on);
            window.__rpgRefit();   // картинка стоя держится над пультом (padLift)
        }
        if (!TOUCH_FIRST) root.classList.add('_off');
        showTouchControls = () => setShown(true);
        window.addEventListener('keydown', (e) => {
            // Наши же нажатия с экранных кнопок — не настоящие; ввод текста — не игра
            const t = e.target;
            if (!e.isTrusted || (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable))) return;
            setShown(false);
        }, { capture: true, passive: true });
        // Геймпад событий о нажатиях не шлёт — пока он подключён, смотрим на кнопки и стики
        let padTimer = 0;
        const watchPads = () => {
            clearInterval(padTimer);
            padTimer = setInterval(() => {
                const pads = navigator.getGamepads ? [...navigator.getGamepads()].filter(Boolean) : [];
                if (!pads.length) { clearInterval(padTimer); return; }
                if (pads.some(p => p.buttons.some(b => b.pressed) || p.axes.some(a => Math.abs(a) > 0.5))) setShown(false);
            }, 250);
        };
        window.addEventListener('gamepadconnected', watchPads);
        if (navigator.getGamepads && [...navigator.getGamepads()].some(Boolean)) watchPads();
    }

    // Ответы в игре пальцем. Строка выбора на телефоне стоя — 17 точек, а палец — 44: промах на полстроки сразу отвечал за игрока.
    //   Стоя — под картинкой слева наши кнопки с теми же ответами (до четырёх, от 48 точек), джойстик на это время спрятан. Нажатие
    //   зовёт select и processOk самого окна: правки плагинов и «недоступно» работают, как от Z.
    //   По строкам на картинке (лёжа, пять ответов и больше, не поместилось) первое касание только выделяет, второе по той же строке
    //   отвечает. Мышь, гость «Играть вместе» и строки от 32 точек — как в самой игре.
    // Только окно ответов (Window_ChoiceList): меню, магазин, бой, ввод числа и выбор предмета не трогаем.
    // На <html>: _rpg_answers — на экране наши кнопки
    function setupAnswers() {
        if (!HAS_TOUCH) return;
        const THIN = 32;                      // строка ниже — пальцем мимо
        const MAX = 4;
        const EDGE = 16, GAP = 8;             // от края экрана и от пульта; между кнопками и до «скрыть»
        const EARLY_MS = 350, AFTER_MS = 400;
        const HINT_KEY = 'rpgfix_answer_tips', HINTS = 3;
        const style = document.createElement('style');
        style.textContent = `
            #_answers { position: fixed; left: ${EDGE}px; display: flex; flex-direction: column; gap: ${GAP}px; padding-bottom: env(safe-area-inset-bottom); opacity: 0.92; }
            #_answers[hidden] { display: none; }
            /* Ответили: кнопки ещё немного держат касания — под ними снова джойстик, а касание по нему листает реплику */
            #_answers._sent { opacity: 0; }
            #_mob_ctrl._menu_on #_answers { visibility: hidden; }
            html._rpg_answers :is(#_stick, #_stick_zone) { visibility: hidden; }
            #_answers button { display: flex; align-items: center; gap: 8px; min-height: 48px; margin: 0; padding: 5px 14px; border: 1px solid rgba(232,223,200,0.42); border-radius: var(--mk-radius-sm);
                background: var(--mk-bg-deep); color: var(--mk-text); font: 500 16px/1.2 var(--mk-font); text-align: left; text-wrap: balance; pointer-events: auto; touch-action: none; }
            #_answers span { flex: 1; min-width: 0; overflow-wrap: anywhere; }
            #_answers svg { width: 18px; height: 18px; flex: 0 0 auto; color: var(--mk-gold); }
            #_answers button._down { border-color: var(--mk-gold); background: var(--mk-gold-fill); color: var(--mk-gold-light); }
            #_answers button[aria-disabled] { opacity: 0.45; }
        `;
        document.head.appendChild(style);
        const html = document.documentElement;
        const byId = (id) => document.getElementById(id);
        const now = () => performance.now();
        const picture = () => ((typeof Graphics !== 'undefined' && Graphics._canvas) || document.querySelector('canvas')).getBoundingClientRect();
        const scale = () => picture().height / (Graphics.height || 1);

        let cur = null;       // открытый вопрос: { w — окно, at — когда открылся, row — строка прошлого касания, held, counts, told }
        let timer = 0;
        let box = null;       // наши кнопки
        let key = '';         // что на них и где они
        let seen = false;     // их видно: не под меню, перемоткой или «Скрыть»
        let lockUntil = 0;
        let press = null;     // { id, b, at } — палец на кнопке
        const asked = () => { try { return !!cur && $gameMessage.isChoice(); } catch (e) { return false; } };
        const waiting = () => {
            if (!asked() || !cur.w.active) return false;
            let n = cur.w;
            while (n.parent) n = n.parent;
            return n === SceneManager._scene;
        };
        const thin = (w) => { try { return w.itemHeight() * scale() < THIN; } catch (e) { return false; } };
        // «Играть вместе», «По очереди»: управление у гостя — клавиш хозяина игра не слышит, а наши кнопки и касание строки (его держит и
        // отдаёт движку setupTouchModeToggle) идут мимо этой защиты
        const mayAnswer = () => !(window.__rpgTogether && window.__rpgTogether.mayPress && !window.__rpgTogether.mayPress());

        // --- Кнопки под картинкой ---
        const DATA = /^[^\s|]+(\|-?\d+)+$/;   // служебная строка плагина вместо слов («yes|3|1»): на экране у игры картинка
        const drop = (e) => { if (press && (!e || e.pointerId === press.id)) { press.b.classList.remove('_down'); press = null; } };
        function makeBox() {
            box = document.createElement('div');
            box.id = '_answers';
            box.addEventListener('pointerdown', (e) => {
                const b = e.target.closest('button');
                // Кто читает быстро, стучит по чёрному полю: касание, что пришлось на появление кнопок, — не ответ
                // И то, что догнало закрытое меню или «Скрыть»: опрос (tick) раз в 100 мс мог их и не застать
                if (!b || e.button > 0 || press || !seen || now() < lockUntil || now() - heldAt < EARLY_MS || now() < window.__rpgAnswered) return;
                press = { id: e.pointerId, b, at: now() };
                try { b.setPointerCapture(e.pointerId); } catch (err) { /* палец уже поднят */ }
                b.classList.add('_down');
            });
            box.addEventListener('pointerup', (e) => {
                const p = press;
                if (!p || e.pointerId !== p.id) return;
                drop(e);
                // Увели палец с кнопки — передумали; лёг второй палец — это «скрыть»
                const r = p.b.getBoundingClientRect();
                if (e.clientX < r.left - 12 || e.clientX > r.right + 12 || e.clientY < r.top - 12 || e.clientY > r.bottom + 12) return;
                if (window.__rpgMulti || (window.__rpgMultiAt || 0) >= p.at || holds.size || !waiting() || !mayAnswer()) return;
                cur.w.select(+p.b.dataset.i);
                cur.w.processOk();
                if (!waiting()) { window.__rpgAnswered = now() + AFTER_MS; tick(); }   // недоступный ответ окно не закрыл
            });
            for (const t of ['pointercancel', 'lostpointercapture']) box.addEventListener(t, drop);
            byId('_mob_ctrl').appendChild(box);
        }
        // Что показать: [{ text, off, badge }] или null — кнопкам не место (лёжа, пульт спрятан, ответов много, читать нечего)
        function answers(raw) {
            const w = cur.w;
            const list = raw.map((s, i) => {
                let text = s;
                // Имена и переменные — в слова ($gameActors, $gameVariables), остальные коды (цвет, значок) — прочь
                try { text = w.convertEscapeCharacters(s).replace(/\x1b/g, '\\'); } catch (e) { /* как есть */ }
                text = msgText(text.replace(/<(?:wordwrap|br)>/gi, ' '));
                return { text: DATA.test(text) ? '' : text, off: !!w.isCommandEnabled && !w.isCommandEnabled(i), badge: (w.__rpgBadges || [])[i] };
            });
            if (!list.some((a) => a.text)) return null;
            for (const [i, a] of list.entries()) if (!a.text) { const n = T.choice_n(i + 1); a.text = n[0].toUpperCase() + n.slice(1); }
            return list;
        }
        // Встают от низа картинки до пульта. Кнопка пульта левее (кнопка «скрыть» посередине) не двигается: ряд, что попал вровень с ней,
        // кончается перед ней. false — не поместились
        function place(pic) {
            const rects = [...byId('_mob_ctrl').querySelectorAll('._btn')].map((b) => {
                const r = b.getBoundingClientRect(), c = b.querySelector('._cap')?.getBoundingClientRect();
                return { left: r.left, capLeft: c && c.width ? Math.min(r.left, c.left) : r.left, top: r.top, bottom: Math.max(r.bottom, c ? c.bottom : 0), width: r.width };
            }).filter((r) => r.width > 0);
            const middle = innerWidth / 2;
            const right = Math.min(innerWidth, ...rects.filter((r) => r.left > middle).map((r) => r.left)) - EDGE;
            const inWay = rects.filter((r) => r.left <= middle);
            box.style.top = `${Math.round(pic.bottom + 12)}px`;
            box.style.width = `${Math.round(right - EDGE)}px`;
            for (const b of box.children) {
                const r = b.getBoundingClientRect();
                const o = inWay.find((x) => r.bottom + GAP > x.top && r.top - GAP < x.bottom);
                if (!o) continue;
                b.style.marginRight = `${Math.ceil(right - o.capLeft + GAP)}px`;
                if (b.firstChild.offsetHeight > 3 * 20) return false;   // четыре строки в узкой кнопке — уже не прочесть с ходу
            }
            return box.getBoundingClientRect().bottom <= innerHeight;
        }
        function render() {
            const w = cur.w, pic = picture(), pad = byId('_mob_ctrl');
            const n = w.maxItems();
            // Лёжа сбоку от картинки места нет. Пульт спрятан (играют с клавиатуры, геймпада) — и кнопок нет
            const fit = !!pad && pad.getClientRects().length > 0 && panelSheet() && n > 0 && n <= MAX && thin(w) && mayAnswer();
            const tr = window.__RPG && window.__RPG.translateText;
            const raw = fit ? Array.from({ length: n }, (_, i) => { const s = String(w.commandName(i) ?? ''); return typeof tr === 'function' ? String(tr(s)) : s; }) : [];
            // Перевод пришёл, экран повернули, открыли «Подсказки» — другие слова или место: кнопки заново
            const k = fit ? JSON.stringify([raw, raw.map((s, i) => !w.isCommandEnabled || w.isCommandEnabled(i)), w.__rpgBadges || 0, innerWidth, innerHeight, Math.round(pic.bottom), byId('_btn_moment').hidden]) : 'no';
            if (k !== key && !press) {
                key = k;
                const list = fit ? answers(raw) : null;
                if (list && !box) makeBox();
                if (box) {
                    box.hidden = !list;
                    box.classList.remove('_sent');
                    box.replaceChildren(...(list || []).map((a, i) => {
                        const b = mkEl('button');
                        b.type = 'button';
                        b.dataset.i = i;
                        if (a.off) b.setAttribute('aria-disabled', 'true');
                        b.append(mkEl('span', '', a.text));
                        // Тот же значок «что будет», что в строке игры (drawBadge)
                        if (BADGE_PATH[a.badge]) b.insertAdjacentHTML('beforeend', `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${BADGE_PATH[a.badge]}"/>${BADGE_FILL[a.badge] ? `<path d="${BADGE_FILL[a.badge]}" fill="currentColor" stroke="none"/>` : ''}</svg>`);
                        return b;
                    }));
                    if (list) box.hidden = !place(pic);
                }
                seen = false;
            }
            const shown = !!box && !box.hidden;
            html.classList.toggle('_rpg_answers', shown);
            // Появились или вернулись из-под меню, «Скрыть», перемотки — первые мгновения не слушают
            const vis = shown && !holds.size && box.getClientRects().length > 0 && getComputedStyle(box).visibility === 'visible';
            if (vis && !seen) lockUntil = now() + EARLY_MS;
            seen = vis;
            // Список ответов слева: невидимая зона джойстика забирала касания по нему. Оставляем ей то, что ниже списка
            const zone = byId('_stick_zone');
            if (zone) {
                const r = pageRectOf(w);
                const under = !!r && r.left < zone.getBoundingClientRect().right;
                zone.style.maxHeight = under ? `${Math.max(0, Math.floor(innerHeight - r.top - r.height))}px` : '';
            }
        }
        function tick() {
            if (waiting()) { render(); return; }
            // Поверх вопроса открыли журнал реплик самой игры: ответа не было, а окно вернётся без start() — ждём его, только без кнопок
            const asleep = asked() && !(now() < window.__rpgAnswered);
            if (!asleep) { clearInterval(timer); cur = null; }
            key = '';
            seen = false;
            drop();
            html.classList.remove('_rpg_answers');
            const zone = byId('_stick_zone');
            if (zone) zone.style.maxHeight = '';
            dropHint();
            if (!box || box.hidden) return;
            if (asleep) { box.hidden = true; return; }
            box.classList.add('_sent');
            setTimeout(() => { if (!cur) box.hidden = true; }, Math.max(0, (window.__rpgAnswered || 0) - now()));
        }
        // Опрос — только пока вопрос открыт: окно закрывают и Z, и гость, и загрузка сейва, а игра под меню ⚙ стоит, и её кадров нет
        function begin(w) {
            drop();
            dropHint();
            // held — сразу: MZ отвечает, когда палец поднят, и помнит «второе нажатие» прошлого вопроса. Палец лёг ещё на реплике
            // («Касания по игре»), а поднят уже над ответами — это не ответ
            cur = { w, at: now(), row: -1, held: finger, counts: false, told: false };
            key = '';
            clearInterval(timer);
            // Сбой (странный плагин) — без кнопок и без правила: игра отвечает сама, как раньше
            const step = () => { try { tick(); } catch (e) { console.warn('[RPG Fixes] Ответы под картинкой:', e); cur = null; tick(); } };
            timer = setInterval(step, 100);
            step();
        }

        // --- Строки на картинке: второе касание по той же строке ---
        // Чем нажали: движок знает только место. Касание приходит событием touchstart или из держателя (setupTouchModeToggle, replay),
        // гость «Играть вместе» — сообщением сети, мышь — mousedown
        let finger = false;
        const rowAt = (w) => (w.hitIndex ? w.hitIndex() : w.hitTest(w.canvasToLocalX(TouchInput.x), w.canvasToLocalY(TouchInput.y)));
        function hint() {
            let told = 0;
            try { told = Number(localStorage.getItem(HINT_KEY)) || 0; } catch (e) { /* без хранилища — покажем */ }
            if (told >= HINTS && !cur.told) return;
            // Три вопроса, а не три касания: водит по строкам — подсказка держится
            if (!cur.told) try { localStorage.setItem(HINT_KEY, String(told + 1)); } catch (e) { /* покажем и в следующий раз */ }
            cur.told = true;
            gameNote(T.answer_again, 0, hintAt);
        }
        // Стоя — под картинкой, рядом со строкой, что тронули; лёжа и при наших кнопках — как все сообщения, сверху
        function hintAt(el) {
            if (!panelSheet() || html.classList.contains('_rpg_answers')) return 0;
            const low = picture().bottom, buttons = byId('_btn_moment')?.getBoundingClientRect();
            const top = Math.min(low + 12, (buttons && buttons.height ? buttons.top : innerHeight) - el.offsetHeight - 2);
            return top < low ? 0 : Math.round(top);
        }
        // Ответили — подсказка уже ни о чём, а под картинкой легла бы на кнопки следующего вопроса
        function dropHint() {
            const note = byId('_game_note');
            if (note && note._place === hintAt) { note.style.display = 'none'; stackCol(); }
        }
        // Новое касание по списку. held — отвечать ему рано: оно первое по этой строке; counts — считать его первым (не то, что
        // пришлось на появление вопроса)
        function touched(w) {
            let row = -1;
            try { if (finger && thin(w)) row = rowAt(w); } catch (e) { /* список плагина — как в самой игре */ }
            const early = now() - cur.at < EARLY_MS, mute = finger && !mayAnswer();
            cur.held = mute || (row >= 0 && (early || row !== cur.row));
            cur.counts = row >= 0 && !early && !mute;
            if (!cur.held || early || mute) return;
            cur.row = row;
            // Строка уже выделена — на картинке ничего не меняется: слышно, что касание принято
            if (row === w.index()) try { SoundManager.playCursor(); } catch (e) { /* без звука */ }
            hint();
        }
        const install = () => {
            // MV и MZ: «нажали» — одно имя, а касание движок запоминает здесь
            if (typeof TouchInput !== 'undefined' && typeof TouchInput._onTrigger === 'function' && !TouchInput._onTrigger.__rpgAnswers) {
                const orig = TouchInput._onTrigger;
                TouchInput._onTrigger = function () {
                    const type = (window.event && window.event.type) || '';
                    finger = window.__rpgReplay ? !/^mouse/.test(type) : type === 'touchstart';
                    return orig.apply(this, arguments);
                };
                TouchInput._onTrigger.__rpgAnswers = true;
            }
            if (typeof Window_ChoiceList === 'undefined') return;
            const W = Window_ChoiceList.prototype;
            const hook = (name, wrap) => {
                const own = Object.prototype.hasOwnProperty.call(W, name) ? W[name] : null;
                if (typeof W[name] !== 'function' || (own && own.__rpgAnswers)) return;
                // Своего метода у окна нет — берём у предка в момент вызова: плагин может поменять его и после нас. Чужие отметки
                // (__rpgRewind) сохраняем, иначе setupSceneMarks обернул бы метод ещё раз
                W[name] = Object.assign(wrap(own || function () { return Object.getPrototypeOf(W)[name].apply(this, arguments); }), own, { __rpgAnswers: true });
            };
            hook('start', (orig) => function () {
                const r = orig.apply(this, arguments);
                begin(this);
                return r;
            });
            let inside = false;   // плагин, подменивший метод поверх нашего, дал бы вторую обёртку — касание считаем один раз
            hook('processTouch', (orig) => function () {
                if (inside || !cur || cur.w !== this || !this.active) return orig.apply(this, arguments);
                inside = true;
                try {
                    const tap = TouchInput.isTriggered() && this.isOpenAndActive();
                    if (tap) touched(this);
                    const r = orig.apply(this, arguments);
                    if (!this.active) { if (finger) window.__rpgAnswered = now() + AFTER_MS; }
                    // MV: палец ведут по списку, и выделение идёт за ним — касание относится к строке, где он сейчас
                    else if (!tap && cur.counts && this._touching && rowAt(this) === this.index()) cur.row = this.index();
                    return r;
                } finally { inside = false; }
            });
            // MV спрашивает при нажатии, MZ — когда палец поднят; и там, и там — перед «ОК» по выделенной строке
            hook('isTouchOkEnabled', (orig) => function () {
                return !(cur && cur.w === this && cur.held) && orig.apply(this, arguments);
            });
        };
        install();
        const installTimer = setInterval(install, 500);
        setTimeout(() => clearInterval(installTimer), 30000);
    }

    // «Пропуск» во всех играх. Пока зажат Ctrl — или наш rpgSkip в состоянии движка (кнопка
    // «Пропуск», палец на картинке, RT), — текст появляется сразу и листается сам, а на выборе ответа
    // останавливается: окно выбора движок ждёт отдельно. Заодно быстрее идут журнал боя
    // и бегущие титры. Раньше кнопка работала только там, где у игры есть свой плагин
    // пропуска на Ctrl, — а он есть не у всех, и клавиши у них разные
    function setupTextSkip() {
        const ctrlDown = () => typeof Input !== 'undefined' && (!!(Input._currentState && Input._currentState.rpgSkip) || (!!Input.isPressed && Input.isPressed('control')));
        // «Пропускать прочитанное» (выбор на эту игру): держат Ctrl — листаются реплики, что человек уже видел, а на первой новой
        // пропуск не действует, и она идёт как обычно; дочитал — снова можно держать. Прочитанное помним всегда (и при выключенном
        // переключателе), по тексту реплики без управляющих кодов и пробелов: после перемотки, загрузки старого сейва и на втором
        // прохождении те же реплики — прочитанные. Хранится в браузере отдельно от настроек (их пишут целиком при каждой правке).
        // Текст — тот, что игра показывает (с переводом, если он включён): сменили перевод — реплики снова новые, и пропуск остановится
        // (лучше остановиться лишний раз, чем проскочить непрочитанное). Реплика без текста (бой, титры) — как раньше, по Ctrl
        let skipRead = !!gameSettings.get('skipRead');
        const READ_KEY = `rpgfix_read_${WHO ? WHO + '/' : ''}${GAME_ID}`;
        const READ_MAX = 60000;
        const readSet = new Set();
        try { for (const h of (localStorage.getItem(READ_KEY) || '').split(',')) if (h) readSet.add(h); } catch (e) { /* без хранилища — до закрытия */ }
        let readSaved = 0;
        const readSave = () => {
            clearTimeout(readSaved);
            readSaved = 0;
            try { localStorage.setItem(READ_KEY, [...readSet].join(',')); } catch (e) { /* нет места — до закрытия */ }
        };
        const textKey = () => {
            let text = '';
            try { if ($gameMessage.hasText()) text = String($gameMessage.allText()).replace(/\\[A-Za-z]+(?:\[[^\]]*\])?|\\.|\s+/g, ''); } catch (e) { /* без реплики */ }
            if (!text) return '';
            let h = 2166136261;
            for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
            return (h >>> 0).toString(36) + text.length.toString(36);
        };
        const markRead = () => {
            const k = textKey();
            if (!k || readSet.has(k)) return;
            readSet.add(k);
            if (readSet.size > READ_MAX) readSet.delete(readSet.values().next().value);
            if (!readSaved) readSaved = setTimeout(readSave, 3000);
        };
        window.addEventListener('pagehide', () => { if (readSaved) readSave(); });
        document.addEventListener('visibilitychange', () => { if (readSaved && document.hidden) readSave(); });
        const skipping = () => {
            if (!ctrlDown()) return false;
            if (!skipRead) return true;
            const k = textKey();
            return !k || readSet.has(k);
        };
        queueMicrotask(() => addMenuItem({
            id: '_sys_skipread', icon: 'skip', label: T.skip_read, isOn: () => skipRead,
            onClick: () => { skipRead = !skipRead; gameSettings.set('skipRead', skipRead); },
        }));
        // Авто-текст (A или пункт ⚙): страница, которая ждёт «дальше», перелистывается сама — через время по длине реплики
        // и не раньше, чем умолк голос (звуки игры), но не дольше 15 с сверх того. Как «Авто» в визуальных новеллах: сцену
        // смотрят без рук. Выбор ждёт, как и при пропуске; под картинкой без текста (V) — стоит. Выбор — на эту игру.
        // Время вышло — «нажали», пока страница не перелистнётся: окно плагина (Saba_Tachie в Ironhold Keep) спрашивает
        // «нажали?» не только там, где листает, и одно «да» уходило мимо. Отсчёт — заново с каждой паузы (startPause)
        let auto = !!gameSettings.get('auto');
        // Пять темпов «Авто» — во сколько раз время на реплику длиннее обычного, как в плеере сцен (AUTO_PACES в
        // frontend/src/galleryView.js). Свой выбор на эту игру; плеер сцен хранит свой отдельно
        const AUTO_PACES = [2, 1.5, 1, 0.7, 0.45];
        let pace = Number(gameSettings.get('autoPace'));
        if (!(pace >= 0 && pace < AUTO_PACES.length) || pace % 1) pace = 2;
        // «Текст сразу»: страница выходит целиком, без печати по буквам; касание или Enter — следующая страница
        let instant = !!gameSettings.get('instant');
        const voiced = () => { try { return AudioManager._seBuffers.some((b) => b && b.isPlaying && b.isPlaying()); } catch (e) { return false; } };
        // Открыта панель рядом с игрой («Кто есть кто», «Подсказки», читы) или меню ⚙, под которым игра идёт (гости «Вместе»), —
        // читают там: ждём, как под картинкой без текста
        const autoTurn = (win) => {
            if (!auto || !win.pause || cleanView || menuShown() || (window.__rpgPanel && window.__rpgPanel.top())) { win._rpgAutoAt = 0; return false; }
            const now = performance.now();
            // Игра стояла («Скрыть», перемотка, галерея, меню ⚙, свёрнутая вкладка), а часы шли: без нового отсчёта реплика, которую
            // читали, пропадала в первый же кадр после возврата
            if (now - (win._rpgAutoSeen || 0) > 400) win._rpgAutoAt = 0;
            win._rpgAutoSeen = now;
            if (!win._rpgAutoAt) {
                let text = '';
                try { text = String($gameMessage.allText()).replace(/\\[A-Za-z]+(?:\[[^\]]*\])?|\\./g, ''); } catch (e) { /* без реплики */ }
                win._rpgAutoAt = now + Math.min(6000, 1200 + 45 * text.length) * AUTO_PACES[pace];
                return false;
            }
            return !(now < win._rpgAutoAt || (voiced() && now < win._rpgAutoAt + 15000));
        };
        // Включён с прошлого запуска — один раз сказать об этом на первой реплике, что ждёт: иначе страницы поедут сами без объяснения
        let autoSaid = !auto;
        const setAuto = (on) => { auto = on; autoSaid = true; gameSettings.set('auto', on); gameNote(on ? T.auto_on : T.auto_off); };
        // Экранной кнопке A (setupTouchControls, captions): включён ли
        window.__rpgAuto = () => auto;
        onOurKey(65, () => setAuto(!auto));
        keyHelp.push({ keyCode: 65, text: T.keys_auto });
        // В меню — после «Момента» и «Перемотки» (их добавляют позже в этом же запуске)
        queueMicrotask(() => addMenuItem({ id: '_sys_auto', icon: 'auto', label: T.auto, isOn: () => auto, onClick: () => setAuto(!auto) }));
        // Темп — по кругу, нынешний — пометкой на пункте; меню остаётся открытым
        queueMicrotask(() => addMenuItem({
            id: '_sys_pace', icon: 'pace', label: T.pace, note: () => T.paces[pace],
            onClick: () => { pace = (pace + 1) % AUTO_PACES.length; gameSettings.set('autoPace', pace); renderMenu(); return true; },
        }));
        queueMicrotask(() => addMenuItem({
            id: '_sys_instant', icon: 'instant', label: T.instant, isOn: () => instant,
            onClick: () => { instant = !instant; gameSettings.set('instant', instant); gameNote(instant ? T.instant_on : T.instant_off); },
        }));
        const orSkip = (proto, name, also) => {
            const orig = proto && proto[name];
            if (typeof orig !== 'function' || orig.__rpgSkip) return;
            proto[name] = function() { return orig.apply(this, arguments) || skipping() || (also ? also(this) : false); };
            proto[name].__rpgSkip = true;
        };
        const apply = () => {
            if (typeof Window_Message === 'undefined') return;
            // Движок спрашивает «нажали?», когда решает показать текст сразу и перелистнуть страницу
            orSkip(Window_Message.prototype, 'isTriggered', autoTurn);
            if (typeof Window_BattleLog !== 'undefined') orSkip(Window_BattleLog.prototype, 'isFastForward');
            if (typeof Window_ScrollText !== 'undefined') orSkip(Window_ScrollText.prototype, 'isFastForward');
            const pause = Window_Message.prototype.startPause;
            if (typeof pause === 'function' && !pause.__rpgSkip) {
                Window_Message.prototype.startPause = function() {
                    this._rpgAutoAt = 0;
                    if (!autoSaid) { autoSaid = true; if (auto) gameNote(T.auto_on); }
                    // Реплика из нескольких страниц (\f): текст в $gameMessage один на все, а пауза — на каждую. Прочитанной она
                    // становится на последней странице (или при закрытии), иначе после первой страницы остальные листались бы непрочитанными
                    const ts = this._textState;
                    if (!(ts && typeof ts.text === 'string' && ts.index < ts.text.length)) markRead();
                    return pause.apply(this, arguments);
                };
                Window_Message.prototype.startPause.__rpgSkip = true;
            }
            // Страница без «ждёт нажатия» (\^) закрывается без паузы — она тоже прочитана
            const term = Window_Message.prototype.terminateMessage;
            if (typeof term === 'function' && !term.__rpgRead) {
                Window_Message.prototype.terminateMessage = function() { markRead(); return term.apply(this, arguments); };
                Window_Message.prototype.terminateMessage.__rpgRead = true;
            }
            // «Текст сразу»: на каждой новой странице сразу ставим то же, что движок ставит по нажатию (_showFast). Только
            // если у окна это поле есть: плагин сообщений со своим выводом (облачко, посимвольная печать со своим счётом) — не трогаем
            const newPage = Window_Message.prototype.newPage;
            if (typeof newPage === 'function' && !newPage.__rpgInstant) {
                Window_Message.prototype.newPage = function() {
                    const r = newPage.apply(this, arguments);
                    try { if (instant && '_showFast' in this) this._showFast = true; } catch (e) { /* плагин сообщений — без сразу */ }
                    return r;
                };
                Window_Message.prototype.newPage.__rpgInstant = true;
            }
            // Паузы внутри текста (\. и \|) тоже пропускаем
            const wait = Window_Message.prototype.updateWait;
            if (typeof wait === 'function' && !wait.__rpgSkip) {
                Window_Message.prototype.updateWait = function() {
                    if (skipping()) this._waitCount = 0;
                    return wait.apply(this, arguments);
                };
                Window_Message.prototype.updateWait.__rpgSkip = true;
            }
        };
        // Плагины сообщений подменяют эти методы своими — поэтому ставим и после них
        apply();
        const timer = setInterval(apply, 500);
        setTimeout(() => clearInterval(timer), 30000);
    }

    // Перевод игры включён (window.__RPG.tl, сервер подставляет его в data/*.json): английский и русский
    // текст длиннее японского. Реплику разбиваем на строки по словам ДО того, как окно посчитает свой размер:
    // окно-«облачко» (MessageWindowPopup и похожие) меряет текст сам, и перенос после этого оставлял его
    // в одну строку, а продолжение обрезалось. Строк больше, чем помещается, — движок листает дальше
    // (Window_Message.needsNewPage); облачко не листает — длинной реплике в нём шрифт меньше (fitPopup).
    // Строку, которую автор центрировал пробелами, ставим по центру заново — по ширине уже переведённого
    // текста. Название в меню шире своего места — тоже шрифтом меньше (slotPick, exFit), а совсем не влезает — короткой формой
    // (shortOf). У оригинала (перевод выключен) не меняется ничего
    function setupTranslationWrap() {
        if (!(window.__RPG && window.__RPG.tl)) return;
        // Ширина строки так, как её нарисует окно. Коды раскрываем сами, а не методом окна: у плагинов он
        // бывает с последствиями (\js<…>, звук, имя говорящего), а здесь он звался бы на каждое слово.
        // \N[1], \P[1], \V[2], \G — как превратятся, значок \I[n] — как значок, прочие коды места не занимают. Код плагина
        // с цифрами после букв (\F1[лицо] у LL_StandingPicture) — тоже код целиком: иначе «1[NLA_Yawn]» мерился как текст,
        // и первая строка такой реплики переносилась на полпути
        const expand = (raw) => {
            // «\\» — сам знак «\», не начало кода: прячем его, пока раскрываем коды
            let text = String(raw).replace(/\\\\/g, '\x1b');
            for (let i = 0; i < 3; i++) {
                text = text.replace(/\\V\[(\d+)\]/gi, (m, n) => { try { return String($gameVariables.value(Number(n))); } catch (e) { return ''; } });
            }
            text = text.replace(/\\N\[(\d+)\]/gi, (m, n) => { try { return ($gameActors.actor(Number(n)) || {}).name() || ''; } catch (e) { return ''; } });
            text = text.replace(/\\P\[(\d+)\]/gi, (m, n) => { try { const a = $gameParty.members()[Number(n) - 1]; return a ? a.name() : ''; } catch (e) { return ''; } });
            text = text.replace(/\\G/gi, () => { try { return TextManager.currencyUnit; } catch (e) { return ''; } });
            return text;
        };
        // Невидимая метка U+2060 в конце куска — «фраза идёт дальше на следующей строке» (её ставит сервер у
        // реплики, переведённой целиком). Для движка и плагинов это обычный знак нулевой ширины, но меряем и
        // показываем мы без неё
        const FLOW = '\u2060';
        const FLOW_END = /\u2060\s*$/;
        const noFlow = (s) => (typeof s === 'string' ? s.split(FLOW).join('') : s);
        // Теги плагинов переноса и выравнивания (<WordWrap>, <br>, <left>, <center>): их читает плагин, на
        // экране они места не занимают. Имя окна (\N<имя>) — не тег: перед «<» стоит буква кода
        const TAG = /(?:^|[^\\A-Za-z])<\/?[A-Za-z][^<>\n]*>/;
        const TAG_ALL = /(^|[^\\A-Za-z])<\/?[A-Za-z][^<>\n]*>/g;
        // Кусок строки одним размером шрифта (коды раскрыты)
        const plainWidth = (win, text) => {
            const icons = (text.match(/\\I\[\d+\]/gi) || []).length;
            const plain = text.replace(/\\[A-Za-z]+(?:\d*\[[^\]]*\])?|\\[{}!.|^<>$]/g, '').replace(/\x1b/g, '\\');
            const iconW = ((typeof ImageManager !== 'undefined' && ImageManager.iconWidth) || (typeof Window_Base !== 'undefined' && Window_Base._iconWidth) || 32) + 4;
            return win.textWidth(plain) + icons * iconW;
        };
        // Размер шрифта внутри строки: \{ и \} — шагом окна (makeFontBigger и makeFontSmaller: у YEP_MessageCore шаг и пределы свои),
        // \FS[n] (MZ, YEP) — n, \FR (YEP) — обычный. Строка крупным шрифтом мерилась обычным и уходила за край окна (Tidepool — на 80 px,
        // Frost Grove — на 19 px). from — размер в начале строки: у реплики \{ действует и на следующих строках, до \};
        // нет — нынешний. Возвращает ширину и размер в конце строки
        const SIZE_CODE = /\\(\{)|\\(\})|\\FS\[(\d+)\]|\\FR(?![A-Za-z[])/gi;
        const SIZE_TEST = /\\(?:[{}]|FS\[\d|FR(?![A-Za-z[]))/i;
        const resized = (win, size, base, m) => {
            if (m[3] !== undefined) return Number(m[3]) > 0 ? Number(m[3]) : size;
            if (!m[1] && !m[2]) return base;
            const up = !!m[1];
            win.contents.fontSize = size;
            try {
                const step = up ? win.makeFontBigger : win.makeFontSmaller;
                if (typeof step === 'function') { step.call(win); return win.contents.fontSize; }
            } catch (e) { /* шагом движка */ }
            return up ? (size <= 96 ? size + 12 : size) : (size >= 24 ? size - 12 : size);
        };
        const sized = (win, raw, from) => {
            const text = expand(noFlow(raw)).replace(TAG_ALL, '$1');
            const c = win.contents;
            const base = c ? c.fontSize : 0;
            let size = from > 0 ? from : base;
            // Размер один на всю строку и тот же, что у холста, — одним замером, как раньше
            if (!c || !(base > 0) || (size === base && !SIZE_TEST.test(text))) return { width: plainWidth(win, text), size };
            let width = 0;
            try {
                let at = 0;
                for (const m of text.matchAll(SIZE_CODE)) {
                    c.fontSize = size;
                    width += plainWidth(win, text.slice(at, m.index));
                    size = resized(win, size, base, m);
                    at = m.index + m[0].length;
                }
                c.fontSize = size;
                width += plainWidth(win, text.slice(at));
            } finally { c.fontSize = base; }
            return { width, size };
        };
        const measure = (win, raw, from) => sized(win, raw, from).width;
        const LEAD = /^[\s　]+/;
        // Части слова: код игры (\C[2], \I[5], \F1[лицо], \.) — целиком, остальное — по букве: перенос внутри кода порвал бы его
        const TOKEN = /\\[A-Za-z]+(?:\d*\[[^\]]*\])?|\\[^A-Za-z]|[\s\S]/gu;
        // Слово крупным шрифтом (\{…\}) шире целой строки — тем размером, что у строки: коды размера в слове парные, их снимаем, и размер
        // после слова тот же. Иначе null
        const unsized = (w) => {
            const up = (w.match(/(?<!\\)\\\{/g) || []).length;
            return up && up === (w.match(/(?<!\\)\\\}/g) || []).length ? w.replace(/(?<!\\)\\[{}]/g, '') : null;
        };
        // Одна строка → строки не шире max: по словам; слово длиннее строки («Увааааа…») — по буквам, крупное слово — сначала
        // обычным размером: иначе его конец ушёл бы за край окна. Так и строка, которую автор кончил сам (жёсткая граница), — шире
        // места она не остаётся. from — размер шрифта в начале строки (sized)
        const wrapLine = (win, body, max, from) => {
            let size = from > 0 ? from : win.contents && win.contents.fontSize;
            if (measure(win, body, size) <= max) return [body];
            const parts = [];
            let cur = '';
            // Готовая строка: следующая начинается тем размером, каким его оставили коды этой
            const push = () => { const part = cur.trimEnd(); parts.push(part); size = sized(win, part, size).size; cur = ''; };
            for (const w of body.match(/\S+\s*/g) || [body]) {
                if (measure(win, cur + w.trimEnd(), size) <= max) { cur += w; continue; }
                if (cur.trim()) push();
                if (measure(win, w.trimEnd(), size) <= max) { cur = w; continue; }
                const small = unsized(w);
                if (small !== null && measure(win, small.trimEnd(), size) <= max) { cur = small; continue; }
                for (const ch of w.match(TOKEN) || []) {
                    if (cur && /\S/.test(ch) && measure(win, cur + ch, size) > max) push();
                    cur += ch;
                }
            }
            if (cur.trim()) parts.push(cur.trimEnd());
            return parts.length ? parts : [body];
        };
        // Строки окна сообщений: каждая — по ширине окна; строка, которую игра ставила по центру пробелами, —
        // снова по центру
        // Куски с меткой U+2060 склеиваем в один абзац и переносим по настоящей ширине (с лицом); абзац не
        // центруем. Мерить нечем — метку убираем, куски идут как есть. room — место текста в окне, каким его поставит
        // игра (placedRoom); 0 — не знаем, по обычному окну
        const faceOffset = () => ((typeof ImageManager !== 'undefined' && ImageManager.faceWidth) || (typeof Window_Base !== 'undefined' && Window_Base._faceWidth) || 144) + 24;
        const rewrap = (win, lines, room) => {
            if (typeof win.textWidth !== 'function' || !win.contents) return lines.map(noFlow);
            if (win.resetFontSettings) win.resetFontSettings();
            const face = typeof $gameMessage !== 'undefined' && $gameMessage.faceName && $gameMessage.faceName();
            const faceW = face ? faceOffset() : 0;
            // Ширина обычного окна сообщений, а не нынешняя: облачка (MessageWindowPopup и подобные) подгоняют
            // окно под текст уже в startMessage, и до него ширина осталась бы от прошлой реплики
            const pad = typeof win.padding === 'number' ? win.padding : 18;
            // (MV — windowWidth(), его меняют и плагины ширины окна; у MZ его нет — ширина экрана)
            const full = typeof win.windowWidth === 'function' ? win.windowWidth() : (typeof Graphics !== 'undefined' && Graphics.boxWidth);
            const width = full > 0 ? full - pad * 2 : (win.contentsWidth ? win.contentsWidth() : win.contents.width);
            const max = (room > 0 ? Math.min(width, room) : width) - faceW - 4;
            if (!(max > 60)) return lines.map(noFlow);
            const space = Math.max(1, win.textWidth(' '));
            const out = [];
            // Размер шрифта в начале строки: \{, \} и \FS[n] действуют до конца реплики, а не строки
            let size = win.contents.fontSize;
            const put = (line) => { out.push(line); if (typeof line === 'string') size = sized(win, line, size).size; };
            for (let i = 0; i < lines.length; i++) {
                if (typeof lines[i] === 'string' && FLOW_END.test(lines[i])) {
                    // Абзац: куски до первого без метки; пустые пропускаем, края режем, склейка — одним пробелом
                    let j = i;
                    let text = '';
                    while (j < lines.length && typeof lines[j] === 'string') {
                        const cur = lines[j++];
                        const piece = noFlow(cur).trim();
                        if (piece) text += (text ? ' ' : '') + piece;
                        if (!FLOW_END.test(cur)) break;
                    }
                    i = j - 1;
                    // С тегом плагина (<WordWrap> и др.) переносит сам плагин: склеиваем без своего переноса, иначе
                    // абзац порвётся дважды
                    if (!text) put('');
                    else if (TAG.test(text)) put(text);
                    else wrapLine(win, text, max, size).forEach(put);
                    continue;
                }
                const line = noFlow(lines[i]);
                if (typeof line !== 'string') { put(line); continue; }
                // По центру — строка с заметным отступом. Один-два «　» — японский отступ под «「», его не трогаем
                const lead = (line.match(LEAD) || [''])[0];
                const centered = lead && line.length > lead.length && win.textWidth(lead) >= max * 0.1;
                const body = centered ? line.replace(LEAD, '') : line;
                for (const part of wrapLine(win, body, max, size)) {
                    if (!centered) { put(part); continue; }
                    const pad = Math.max(0, Math.floor((max - measure(win, part, size)) / 2 / space));
                    put(' '.repeat(pad) + part);
                }
            }
            return out;
        };
        // Размер шрифта окна (__rpgFont) — ставит apply: drawTextEx сам сбрасывает шрифт к обычному, после
        // сброса ставим наш
        const baseFont = (win) => {
            win.__rpgFont = 0;
            if (win.resetFontSettings) win.resetFontSettings();
            return win.contents.fontSize;
        };
        // Окно подсказки (описание предмета, навыка, профиль героя) не переносит строки: переносим сами, а не
        // влезает по высоте — уменьшаем шрифт по 2 пикселя, но не меньше 60%
        const fitHelp = (win, text) => {
            win.__rpgFont = 0;
            if (typeof text !== 'string' || !text || typeof win.textWidth !== 'function' || !win.contents) return text;
            const base = baseFont(win);
            const pad = typeof win.textPadding === 'function' ? win.textPadding() : 8;
            const max = (win.contentsWidth ? win.contentsWidth() : win.contents.width) - pad * 2;
            const height = win.contentsHeight ? win.contentsHeight() : win.contents.height;
            // Высота строки текста: MV — шрифт + 8, MZ — lineHeight на обычный шрифт
            const mz = typeof Utils !== 'undefined' && Utils.RPGMAKER_NAME === 'MZ';
            const spacing = mz ? Math.max(4, (win.lineHeight ? win.lineHeight() : 36) - base) : 8;
            const lines = text.split('\n');
            if (lines.every((l) => measure(win, l) <= max)) return text;
            let best = text;
            for (let size = base; size >= Math.max(14, Math.round(base * 0.6)); size -= 2) {
                win.contents.fontSize = size;
                const wrapped = [];
                for (const l of lines) wrapped.push(...wrapLine(win, l, max));
                best = wrapped.join('\n');
                if (wrapped.length * (size + spacing) <= height) {
                    win.__rpgFont = size === base ? 0 : size;
                    break;
                }
                win.__rpgFont = size;
            }
            if (win.resetFontSettings) win.resetFontSettings();
            return best;
        };
        // Вариант ответа шире окна выбора (оно не шире экрана) — этот вариант рисуем шрифтом поменьше, но не
        // меньше 60%
        const choiceFont = (win, index) => {
            const name = win.commandName ? win.commandName(index) : '';
            const rect = win.itemLineRect ? win.itemLineRect(index) : win.itemRectForText(index);
            const base = baseFont(win);
            const w = measure(win, name || '');
            return w > rect.width ? Math.max(14, Math.round(base * 0.6), Math.floor((base * rect.width) / w)) : 0;
        };
        // Облачко (MessageWindowPopup: у окна есть isPopup) не листает — needsNewPage у него всегда «нет», высота
        // по тексту, и над героем у верхнего края 6–7 строк перевода уходят за экран. Реплика в облачке после
        // переноса длиннее 4 строк (или строк окна, если их меньше) — шрифт этой реплики меньше по 2 пикселя, пока
        // не уложится, но не меньше 80%; не уложилась и так — остаётся на 80%. Следующая реплика — снова своим шрифтом
        const popupNow = (win) => {
            if (typeof win.isPopup !== 'function') return false;
            // Цель облачка плагин берёт в своём startMessage, а он позже нашего: без этого и шрифт для переноса,
            // и «облачко или нет» были бы от прошлой реплики
            if (typeof win.updateTargetCharacterId === 'function') win.updateTargetCharacterId();
            return !!win.isPopup();
        };
        // Место текста в обычном окне — каким его поставит startMessage игры. Плагины окна сужают и двигают его в
        // updatePlacement (LL_MessageWindowAdjust — окно без лица, NRP_MessageWindow — своя ширина и сдвиг текста
        // AdjustMessageX), а движок зовёт его уже после переноса — строка по ширине экрана уходила за рамку. Ставим окно
        // заранее, от обычной ширины (у облачка прошлой реплики она своя, вернёт её только startMessage), меряем, сколько
        // холста видно — рамка, сдвиг текста, край экрана, — и возвращаем окно как было. Не вышло — 0, как раньше
        const placedRoom = (win) => {
            if (typeof win.updatePlacement !== 'function' || !(win.width > 0)) return 0;
            const keep = [win.x, win.y, win.width, win.height];
            const put = (x, y, w, h) => { if (typeof win.move === 'function') win.move(x, y, w, h); else Object.assign(win, { x, y, width: w, height: h }); };
            try {
                const base = typeof win.windowWidth === 'function' ? win.windowWidth() : win.width;
                if (base > 0 && base !== win.width) put(win.x, win.y, base, win.height);
                win.updatePlacement();
                const pad = typeof win.padding === 'number' ? win.padding : 18;
                // Холст в окне: у MZ стоит в 0, у MV — на отступе. Сдвиг берём, каким он стал после updatePlacement: плагин,
                // что двигает холст позже (в startMessage или newPage), даст сдвиг прошлой реплики — строка выйдет уже или
                // шире на разницу сдвигов, не больше. «|| 0» — x холста не число (NaN), считаем без сдвига
                const sprite = win._contentsSprite || win._windowContentsSprite;
                const shift = sprite ? Math.max(0, sprite.x - (win._contentsSprite ? 0 : pad)) || 0 : 0;
                const screen = typeof Graphics !== 'undefined' && Graphics.boxWidth > 0 ? Graphics.boxWidth - win.x : win.width;
                return Math.min(win.width - pad, screen) - pad - shift;
            } catch (e) {
                return 0;
            } finally {
                try { put(keep[0], keep[1], keep[2], keep[3]); } catch (e) { /* окно поставит startMessage */ }
            }
        };
        // Прозрачное окно (фон реплики «прозрачный»): рамку рисует сама игра картинкой, а окно бывает шире её — игра сдвигает окно
        // вправо, не сужая, и перевод уходил за нарисованную рамку на сотни пикселей. Рамку узнаём по строкам автора: он подгонял
        // их под неё. Сервер даёт ширину почти самой длинной строки игры в японских знаках (window.__RPG.widest — без лица и с
        // лицом, gametext widestLines), знак меряем шрифтом окна. Строки автора уже места окна на 10% и больше — переносим по ним;
        // почти во всё окно — рамка и есть окно, как было. room — место по окну (placedRoom); 0 — не знаем, рамку не ищем.
        // Реплик того же вида (с лицом или без) у игры меньше 30 — их ширина 0, и рамку знаем только по репликам другого вида:
        // у Storm Wharf и Lorena реплик с лицом мало, и реплика с лицом по строкам без лица сузилась бы ещё на ширину лица, а та
        // ли там рамка, не проверить. Не знаем — переносим по окну, как было.
        // Так же — окно с обычным фоном, у которого плагин спрятал рамку и рисует свою картинку (WindowBackImage: frameVisible у MZ,
        // спрайт рамки у MV): у DUSK FIELD окно во весь экран, а рамка-картинка ~860 px. У английской игры сервер даёт сами строки
        // автора (widest.lines): латиница в шрифте игры разной ширины. Меряем их шрифтом игры, без нашего RpgTlFont впереди — под
        // него автор их не подгонял: на время замера холст собирает шрифт без него (_makeFontNameText — им холст и меряет; fontFace
        // не трогаем: у плагинов бывает свой сеттер). Сервер дал строки возле 99,9-й доли по числу знаков и место доли среди них
        // (widest.at): замеры ставим по ширине и берём этот — порядок по числу знаков у латиницы неточен
        const frameHidden = (win) => win.frameVisible === false || (!!win._frameSprite && win._frameSprite.visible === false) ||
            (!!win._windowFrameSprite && win._windowFrameSprite.visible === false);
        const authorWidth = (win, lines, at) => {
            if (!Array.isArray(lines) || !lines.length) return 0;
            const c = win.contents;
            const make = typeof c._makeFontNameText === 'function' ? c._makeFontNameText : null;
            const own = Object.prototype.hasOwnProperty.call(c, '_makeFontNameText');
            if (make) c._makeFontNameText = function() { const f = make.apply(this, arguments); return typeof f === 'string' ? f.replace(/(["']?)RpgTl\w*\1\s*,\s*/g, '') : f; };
            try {
                const w = lines.map((l) => measure(win, l)).sort((a, b) => a - b);
                return w[Math.min(w.length - 1, Math.max(0, Number(at) || 0))] || 0;
            } finally { if (own) c._makeFontNameText = make; else if (make) delete c._makeFontNameText; }
        };
        const drawnFrame = (win, room) => {
            const widest = window.__RPG.widest;
            if (!(room > 0) || !widest || typeof win.textWidth !== 'function' || !win.contents) return 0;
            if (typeof $gameMessage === 'undefined' || typeof $gameMessage.background !== 'function') return 0;
            const bg = $gameMessage.background();
            if (bg !== 2 && !(bg === 0 && frameHidden(win))) return 0;
            const face = $gameMessage.faceName && $gameMessage.faceName();
            const lines = widest.lines;
            if (lines ? !((face ? lines.face : lines.text) || []).length : !((face ? widest.face : widest.text) > 0)) return 0;
            if (win.resetFontSettings) win.resetFontSettings();
            let text = 0;
            let faced = 0;
            if (lines) {
                const at = widest.at || {};
                text = authorWidth(win, lines.text, at.text);
                faced = authorWidth(win, lines.face, at.face);
            } else {
                const em = win.textWidth('\u3042') || win.contents.fontSize;
                text = widest.text > 0 ? widest.text * em : 0;
                faced = widest.face > 0 ? widest.face * em : 0;
            }
            const edge = Math.max(text, faced > 0 ? faced + faceOffset() : 0);
            return edge > 0 && edge < room * 0.9 ? Math.ceil(edge) : 0;
        };
        const countLines = (lines) => lines.join('\n').split('\n').length;
        const fitPopup = (win, shown) => {
            win.__rpgFont = 0;
            let popup = false;
            try { popup = popupNow(win); } catch (e) { popup = false; }
            const room = popup ? 0 : placedRoom(win);
            let frame = 0;
            try { frame = drawnFrame(win, room); } catch (e) { frame = 0; }
            let lines = rewrap(win, shown, frame || room);
            if (!popup || typeof win.textWidth !== 'function' || !win.contents) return lines;
            const rows = typeof win.numVisibleRows === 'function' ? Number(win.numVisibleRows()) : 0;
            const limit = Math.min(4, rows >= 1 ? rows : 4);
            if (countLines(lines) <= limit) return lines;
            const base = baseFont(win);
            const min = Math.round(base * 0.8);
            for (let size = base - 2; size > min - 2 && countLines(lines) > limit; size -= 2) {
                win.__rpgFont = Math.max(min, size);
                lines = rewrap(win, shown);
            }
            return lines;
        };
        // Название в меню (предмет, навык, пункт команды) шире своего места: движок сжимает строку холстом по
        // ширине, и перевод вдвое длиннее японского становится кашей. Шире на 15% и больше — эту строку рисуем
        // шрифтом меньше, чтобы влезла, но не меньше 70%; что не влезло и так, сжимает холст, как раньше. Чуть
        // шире — сжатие почти не видно, шрифт прежний. Меряем шрифтом окна сейчас: игра могла уменьшить его сама.
        // Только строка перевода — с латиницей или кириллицей и без японских букв: японскую строку и цифры в узкой
        // колонке автор рассчитывал на сжатие холстом, они остаются как у игры. Строку из словаря экрана окно
        // нарисует переведённой (setupTranslationDisplay: textWidth и drawText) — судим по ней
        const SLOT_LETTER = /[A-Za-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u024F\u0400-\u04FF]/;
        const SLOT_CJK = /[\u3040-\u30ff\u3400-\u9fff\uff66-\uff9f]/;
        // Короткая форма названия (сервер: short_forms → mimikin-tl.json, setupTranslationDisplay кладёт в __RPG.shortOf). Ключ — название
        // целиком; у строки с кодами по краям («\I[5]Использовать снаряжение» у FlyCat_CommandIcon) — её середина, коды остаются на месте.
        // Нет — ''
        const EDGE = /^((?:\\[A-Za-z]+(?:\d*\[[^\]]*\])?|\s)*)([\s\S]*?)((?:\\[A-Za-z]+(?:\d*\[[^\]]*\])?|\s)*)$/;
        const shortOf = (shown) => {
            const get = window.__RPG.shortOf;
            if (typeof get !== 'function' || typeof shown !== 'string') return '';
            const whole = get(shown);
            if (typeof whole === 'string' && whole) return whole;
            const m = EDGE.exec(shown);
            if (!m || !m[2] || m[2] === shown || m[2].includes('\\')) return '';
            const mid = get(m[2]);
            return typeof mid === 'string' && mid ? m[1] + mid + m[3] : '';
        };
        // Шрифт меньше читается, пока холсту остаётся сжать строку не сильнее чем до 80%: шире места почти вдвое и больше — буквы
        // сливаются («Мистические инструменты» в 84 px Winter-Gate — 38%, имя героя WILLOW GLEN — 61%). Тогда рисуем короткую форму, если
        // она читается лучше; её нет — как раньше
        const READABLE = 0.8;
        const slotSize = (cur, w, maxWidth) => (w >= maxWidth * 1.15 ? Math.min(cur, Math.max(12, Math.round(cur * 0.7), Math.floor((cur * maxWidth) / w))) : cur);
        const squeezeOf = (cur, w, size, maxWidth) => Math.min(1, maxWidth / ((w * size) / cur));
        // → { size (0 — шрифт прежний), text (короткая форма или null) } или null — рисовать как есть
        const slotPick = (win, text, maxWidth) => {
            if (typeof text !== 'string' || !text || !(maxWidth > 0) || maxWidth > 100000 || !win.contents || typeof win.textWidth !== 'function') return null;
            const tr = window.__RPG.translateText;
            const shown = typeof tr === 'function' ? String(tr(text)) : text;
            if (!SLOT_LETTER.test(shown) || SLOT_CJK.test(shown)) return null;
            const cur = win.contents.fontSize;
            const w = win.textWidth(text);
            if (!(cur > 0) || !(w >= maxWidth * 1.15)) return null;
            const size = slotSize(cur, w, maxWidth);
            const squeeze = squeezeOf(cur, w, size, maxWidth);
            const short = squeeze < READABLE ? shortOf(shown) : '';
            const ws = short ? win.textWidth(short) : 0;
            if (ws > 0) {
                const s = slotSize(cur, ws, maxWidth);
                if (squeezeOf(cur, ws, s, maxWidth) > squeeze) return { size: s < cur ? s : 0, text: short };
            }
            return size < cur ? { size, text: null } : null;
        };
        // Строка с кодами в своё место — drawTextEx с шириной (пункт меню со значком у FlyCat_CommandIcon, класс в списке
        // NRP_AdditionalCCScene). Её движок не сжимает, а рисует по букве: что не влезло, обрезал край окна или накрыло соседнее (цифру
        // уровня). Шире места — шрифт меньше на это рисование, не меньше 70%, как у drawText; не влезла и так — короткая форма, если с
        // ней вылезает меньше. Только одна строка перевода без смены размера внутри; реплики, подсказка и варианты ответа подбирают шрифт
        // сами (fitPopup, fitHelp, choiceFont). → { size, base, text } или null — рисовать как есть. Замер — на каждое рисование, без
        // памяти: подпись HUD плагин может рисовать каждый кадр, но это +2 мкс на строку, что влезает, и +9 мкс — шире места, при 6–8 мкс
        // на само рисование MZ (Chromium); у MV, что рисует по букве, разницы не видно. Память по шрифту, ширине и строке
        // сберегла бы меньше, чем стоит риск нарисовать по устаревшему замеру
        const widthAt = (win, text, size) => {
            const c = win.contents;
            const keep = c.fontSize;
            c.fontSize = size;
            try { return measure(win, text); } finally { c.fontSize = keep; }
        };
        // Значок шрифтом не уменьшается: размер по формуле — первая прикидка, дальше по замеру
        const fitEx = (win, text, w, base, width) => {
            const min = Math.min(base, Math.max(12, Math.round(base * 0.7)));
            let size = Math.max(min, Math.min(base, Math.floor((base * width) / w)));
            let at = widthAt(win, text, size);
            while (at > width && size > min) at = widthAt(win, text, --size);
            return { size, at };
        };
        const exFit = (win, text, width) => {
            if (typeof text !== 'string' || !text || text.includes('\n') || !(width > 0) || width > 100000 || win.__rpgFont ||
                !win.contents || typeof win.textWidth !== 'function') return null;
            for (const name of ['Window_Message', 'Window_Help', 'Window_ChoiceList']) {
                const cls = typeof window[name] === 'function' ? window[name] : null;
                if (cls && win instanceof cls) return null;
            }
            const tr = window.__RPG.translateText;
            const shown = noFlow(typeof tr === 'function' ? String(tr(text)) : text);
            const plain = expand(shown);
            if (SIZE_TEST.test(plain) || !SLOT_LETTER.test(plain) || SLOT_CJK.test(plain)) return null;
            // Замер — шрифтом, которым нарисует drawTextEx (он сам сбросит шрифт); после замера шрифт окна как был: MV считает высоту
            // строки ещё до сброса (calcTextHeight)
            const prev = win.contents.fontSize;
            try {
                const base = baseFont(win);
                const w = measure(win, shown);
                // 2 px — запас на замер: окно имени MZ ставит ширину по textSizeEx, он меряет кусками между кодами
                if (!(base > 0) || !(w > width + 2)) return null;
                const full = fitEx(win, shown, w, base, width);
                let pick = { size: full.size, base, text: null };
                const short = full.at > width ? shortOf(shown) : '';
                if (short) {
                    const ws = measure(win, short);
                    const s = ws > width ? fitEx(win, short, ws, base, width) : { size: base, at: ws };
                    if (s.at < full.at) pick = { size: s.size, base, text: short };
                }
                return pick.size < base || pick.text ? pick : null;
            } finally { win.contents.fontSize = prev; }
        };
        // Плагины, которые сами переносят строки по одной букве (японскому так можно — пробелов нет), рвут
        // переведённое слово посередине: «with yo / u». Окно, которое режет строку своим tokenizeLine на буквы и
        // переносит по ним (wrapLineToWidth), получает буквы одного слова одним куском, с пробелом после него, —
        // перенос идёт между словами. Японские буквы и коды (\C[2]) — по одной, как были. Кусок не длиннее
        // WORD_MAX букв: слово шире окна плагин ставит целиком и выводит за рамку — такое режем, как раньше
        const WORD_CH = /^[^\s\x1b\\\u3000-\u303f\u3040-\u30ff\u3400-\u9fff\uff00-\uffef]$/;
        const WORD_MAX = 20;
        const wordTokens = (tokens) => {
            const out = [];
            for (const t of tokens) {
                const last = out.length ? out[out.length - 1] : null;
                const inWord = typeof last === 'string' && last && last[0] !== '\x1b' && last[0] !== '\\' && WORD_CH.test(last[last.length - 1]) &&
                    (last.length < WORD_MAX || /\s/.test(t));
                if (inWord && typeof t === 'string' && t.length === 1 && (WORD_CH.test(t) || /\s/.test(t))) out[out.length - 1] = last + t;
                else out.push(t);
            }
            return out;
        };
        const wordWrap = (proto) => {
            if (!proto || !Object.prototype.hasOwnProperty.call(proto, 'tokenizeLine') || typeof proto.tokenizeLine !== 'function' ||
                typeof proto.wrapLineToWidth !== 'function' || proto.tokenizeLine.__rpgWrap) return;
            const tokenize = proto.tokenizeLine;
            proto.tokenizeLine = function() {
                const tokens = tokenize.apply(this, arguments);
                try { return Array.isArray(tokens) ? wordTokens(tokens) : tokens; } catch (e) { return tokens; }
            };
            proto.tokenizeLine.__rpgWrap = true;
        };
        // После сброса шрифта — наш размер (__rpgFont). Свой resetFontSettings бывает и у окна сообщений:
        // MessageWindowPopup (MV) ставит в нём шрифт облачка, и обёртка Window_Base до этого не доходит
        const keepFont = (proto) => {
            const reset = proto && Object.prototype.hasOwnProperty.call(proto, 'resetFontSettings') && proto.resetFontSettings;
            if (typeof reset !== 'function' || reset.__rpgFont) return;
            proto.resetFontSettings = function() {
                reset.apply(this, arguments);
                if (this.__rpgFont && this.contents) this.contents.fontSize = this.__rpgFont;
            };
            proto.resetFontSettings.__rpgFont = true;
        };
        const apply = () => {
            // Класс такого окна плагин не выносит наружу — узнаём его, когда окно создаётся
            const init = typeof Window_Base !== 'undefined' && Window_Base.prototype.initialize;
            if (typeof init === 'function' && !init.__rpgWrap) {
                Window_Base.prototype.initialize = function() {
                    try {
                        for (let p = Object.getPrototypeOf(this); p && p !== Window_Base.prototype; p = Object.getPrototypeOf(p)) wordWrap(p);
                    } catch (e) { /* перенос — как у плагина */ }
                    return init.apply(this, arguments);
                };
                Window_Base.prototype.initialize.__rpgWrap = true;
            }
            if (typeof Window_Base !== 'undefined') keepFont(Window_Base.prototype);
            // Строка в своё место (названия в меню) — шрифт меньше на время этого рисования. Плагин может обернуть
            // drawText поверх нашего, тогда оборачиваем ещё раз; внутренняя наша обёртка шрифт уже не трогает
            if (typeof Window_Base !== 'undefined' && typeof Window_Base.prototype.drawText === 'function' && !Window_Base.prototype.drawText.__rpgWrap) {
                const drawText = Window_Base.prototype.drawText;
                Window_Base.prototype.drawText = function(text, x, y, maxWidth) {
                    if (this.__rpgSlot) return drawText.apply(this, arguments);
                    let pick = null;
                    try { pick = slotPick(this, text, maxWidth); } catch (e) { pick = null; }
                    if (!pick) return drawText.apply(this, arguments);
                    // Короткая форма — только на экран: название в данных и сохранении — полное
                    const args = Array.prototype.slice.call(arguments);
                    if (pick.text) args[0] = pick.text;
                    const prev = this.contents.fontSize;
                    if (pick.size) this.contents.fontSize = pick.size;
                    this.__rpgSlot = true;
                    try { return drawText.apply(this, args); } finally { this.__rpgSlot = false; this.contents.fontSize = prev; }
                };
                Window_Base.prototype.drawText.__rpgWrap = true;
            }
            // drawTextEx с шириной (exFit) — так же, своим шрифтом через keepFont: drawTextEx сам сбрасывает шрифт. Перевод на экране
            // (setupTranslationDisplay) оборачивает drawTextEx тоже: наша обёртка несёт и его отметку (__rpgTl), иначе обе оборачивали
            // бы друг друга каждые 500 мс. Плагин обернул поверх — оборачиваем ещё раз; внутренняя наша обёртка ничего не трогает
            const drawEx = typeof Window_Base !== 'undefined' && Window_Base.prototype.drawTextEx;
            if (typeof drawEx === 'function' && !drawEx.__rpgFit) {
                Window_Base.prototype.drawTextEx = function(text, x, y, width) {
                    if (this.__rpgSlot) return drawEx.apply(this, arguments);
                    let pick = null;
                    try { pick = exFit(this, text, width); } catch (e) { pick = null; }
                    if (!pick) return drawEx.apply(this, arguments);
                    const args = Array.prototype.slice.call(arguments);
                    if (pick.text) args[0] = pick.text;
                    if (pick.size < pick.base) this.__rpgFont = pick.size;
                    this.__rpgSlot = true;
                    try { return drawEx.apply(this, args); } finally {
                        this.__rpgSlot = false;
                        this.__rpgFont = 0;
                        // После — обычный шрифт: число рядом (уровень у NRP_AdditionalCCScene) игра рисует следом, без сброса шрифта
                        if (this.contents && this.contents.fontSize === pick.size) this.contents.fontSize = pick.base;
                    }
                };
                Window_Base.prototype.drawTextEx.__rpgFit = true;
                Window_Base.prototype.drawTextEx.__rpgTl = true;
            }
            if (typeof Window_Help !== 'undefined' && !Window_Help.prototype.setText.__rpgWrap) {
                const setText = Window_Help.prototype.setText;
                Window_Help.prototype.setText = function(text) {
                    let fitted = text;
                    try { fitted = fitHelp(this, text); } catch (e) { fitted = text; this.__rpgFont = 0; }
                    // Тот же текст — окно не перерисуется, а шрифт для него уже подобран
                    return setText.call(this, fitted);
                };
                Window_Help.prototype.setText.__rpgWrap = true;
            }
            if (typeof Window_ChoiceList !== 'undefined' && !Window_ChoiceList.prototype.drawItem.__rpgWrap) {
                const drawItem = Window_ChoiceList.prototype.drawItem;
                Window_ChoiceList.prototype.drawItem = function(index) {
                    try { this.__rpgFont = choiceFont(this, index); } catch (e) { this.__rpgFont = 0; }
                    // После — обычный шрифт: плагин может рисовать дальше без сброса шрифта
                    try { return drawItem.apply(this, arguments); } finally { this.__rpgFont = 0; try { this.resetFontSettings(); } catch (e) { /* пусть */ } }
                };
                Window_ChoiceList.prototype.drawItem.__rpgWrap = true;
            }
            // Профиль героя в MV (окно статуса, переносов там нет): строка шире окна — шрифт меньше, до 60%
            if (typeof Window_Status !== 'undefined' && typeof Window_Status.prototype.drawProfile === 'function' && !Window_Status.prototype.drawProfile.__rpgWrap) {
                const drawProfile = Window_Status.prototype.drawProfile;
                Window_Status.prototype.drawProfile = function(x) {
                    try {
                        const base = baseFont(this);
                        const text = this._actor && this._actor.profile ? this._actor.profile() : '';
                        const widest = String(text || '').split('\n').reduce((a, l) => Math.max(a, measure(this, l)), 0);
                        const room = (this.contentsWidth ? this.contentsWidth() : this.contents.width) - (x || 0);
                        this.__rpgFont = widest > room ? Math.max(14, Math.round(base * 0.6), Math.floor((base * room) / widest)) : 0;
                    } catch (e) { this.__rpgFont = 0; }
                    try { return drawProfile.apply(this, arguments); } finally { this.__rpgFont = 0; try { this.resetFontSettings(); } catch (e) { /* пусть */ } }
                };
                Window_Status.prototype.drawProfile.__rpgWrap = true;
            }
            if (typeof Window_Message === 'undefined') return;
            keepFont(Window_Message.prototype);
            const start = Window_Message.prototype.startMessage;
            if (typeof start !== 'function' || start.__rpgWrap) return;
            Window_Message.prototype.startMessage = function() {
                try {
                    const texts = $gameMessage._texts;
                    // Шрифт прошлой реплики не переходит на эту (вторая наша обёртка — та же реплика, шрифт её)
                    if (!(texts && texts.__rpgWrapped)) this.__rpgFont = 0;
                    if (Array.isArray(texts) && !texts.__rpgWrapped) {
                        // Перевод на экране — прямо перед выводом: до этого реплику видят только код и плагины
                        const shown = window.__RPG.translateText ? texts.map((x) => window.__RPG.translateText(x)) : texts;
                        const next = fitPopup(this, shown);
                        next.__rpgWrapped = true;
                        $gameMessage._texts = next;
                    }
                } catch (e) {
                    // Перенос не удался — текст как есть, но без нашей метки (плагины её не ждут) и своим шрифтом
                    this.__rpgFont = 0;
                    try { $gameMessage._texts = $gameMessage._texts.map(noFlow); } catch (e2) { /* пусть */ }
                }
                return start.apply(this, arguments);
            };
            Window_Message.prototype.startMessage.__rpgWrap = true;
        };
        // Плагины сообщений ставят свой startMessage — оборачиваем и его
        apply();
        const timer = setInterval(apply, 500);
        setTimeout(() => clearInterval(timer), 30000);
    }

    // Проверка игры из библиотеки («Проверить в игре»): страница открыта с ?mimikin-check=1 в маленькой рамке.
    // Сама проходит то, что видит игрок в первые минуты: заголовок, настройки, новая игра, реплики подряд
    // (нажимает «OK»), меню — и собирает ошибки («Failed to load», сбои кода). Сохранения и настройки не
    // пишет, звук выключен. Итог — окну библиотеки (postMessage, тип mimikin-check)
    function setupSelfTest() {
        if (!/[?&]mimikin-check=1(?:&|$)/.test(location.search)) return;
        window.__RPG = window.__RPG || {};
        const st = window.__RPG.selftest = { errors: [], steps: [] };
        const post = (data) => { try { window.parent.postMessage(Object.assign({ type: 'mimikin-check' }, data), '*'); } catch (e) { /* без рамки */ } };
        const quiet = () => {
            try {
                if (typeof DataManager !== 'undefined' && DataManager.saveGame && !DataManager.saveGame.__rpgCheck) {
                    const mz = typeof Utils !== 'undefined' && Utils.RPGMAKER_NAME === 'MZ';
                    DataManager.saveGame = function() { return mz ? Promise.resolve(0) : true; };
                    DataManager.saveGame.__rpgCheck = true;
                }
                if (typeof ConfigManager !== 'undefined' && ConfigManager.save && !ConfigManager.save.__rpgCheck) {
                    ConfigManager.save = function() {};
                    ConfigManager.save.__rpgCheck = true;
                }
                // Запись мимо saveGame: глобальная информация, прямые сохранения плагинов
                if (typeof DataManager !== 'undefined' && DataManager.saveGlobalInfo && !DataManager.saveGlobalInfo.__rpgCheck) {
                    DataManager.saveGlobalInfo = function() {};
                    DataManager.saveGlobalInfo.__rpgCheck = true;
                }
                if (typeof StorageManager !== 'undefined') {
                    for (const name of ['save', 'saveObject', 'saveZip', 'saveToForage', 'saveToLocalFile', 'saveToWebStorage', 'remove', 'removeForage', 'removeLocalFile', 'removeWebStorage']) {
                        const fn = StorageManager[name];
                        if (typeof fn !== 'function' || fn.__rpgCheck) continue;
                        StorageManager[name] = function() { return typeof Promise !== 'undefined' ? Promise.resolve() : undefined; };
                        StorageManager[name].__rpgCheck = true;
                    }
                }
                document.querySelectorAll('video, audio').forEach((m) => { m.muted = true; });
                if (typeof WebAudio !== 'undefined' && WebAudio.setMasterVolume) WebAudio.setMasterVolume(0);
                if (typeof AudioManager !== 'undefined' && 'masterVolume' in AudioManager) AudioManager.masterVolume = 0;
            } catch (e) { /* не вышло — проверка всё равно идёт */ }
        };
        const quietTimer = setInterval(quiet, 200);
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const scene = () => { try { return SceneManager._scene.constructor.name; } catch (e) { return ''; } };
        const ok = () => {
            try {
                Input._currentState.ok = true;
                setTimeout(() => { Input._currentState.ok = false; }, 90);
            } catch (e) { /* ещё нет движка */ }
        };
        const waitFor = async (test, ms) => {
            const end = Date.now() + ms;
            while (Date.now() < end) {
                try { if (test()) return true; } catch (e) { /* дальше */ }
                await sleep(250);
            }
            return false;
        };
        const step = (name, passed) => { st.steps.push({ name, ok: !!passed }); post({ phase: 'step', step: name, ok: !!passed }); };
        (async () => {
            try {
                post({ phase: 'start' });
                // Заставки до заголовка — пропускаем нажатием «OK»
                const title = await waitFor(() => {
                    const s = scene();
                    if (s && s !== 'Scene_Boot' && s !== 'Scene_Title') ok();
                    return s === 'Scene_Title';
                }, 120000);
                step('title', title);
                if (title) {
                    await sleep(1500);
                    const t = SceneManager._scene;
                    if (t.commandOptions) t.commandOptions(); else SceneManager.push(Scene_Options);
                    const opts = await waitFor(() => scene() !== 'Scene_Title', 5000);
                    await sleep(1500);
                    step('options', opts && !st.errors.length);
                    SceneManager.goto(Scene_Title);
                    await waitFor(() => scene() === 'Scene_Title', 8000);
                    await sleep(1000);
                    const t2 = SceneManager._scene;
                    if (t2.commandNewGame) t2.commandNewGame();
                    else { DataManager.setupNewGame(); SceneManager.goto(Scene_Map); }
                    // Реплики и выбор подряд: полминуты нажимаем «OK», как игрок
                    const end = Date.now() + 30000;
                    let map = false;
                    while (Date.now() < end) {
                        if (scene() === 'Scene_Map') map = true;
                        ok();
                        await sleep(400);
                    }
                    step('play', map);
                    // Реплика ещё идёт — дожимаем «OK», пока не закончится (до 15 секунд), потом меню
                    await waitFor(() => { ok(); return scene() === 'Scene_Map' && !$gameMessage.isBusy() && !$gameMap.isEventRunning(); }, 15000);
                    if (scene() === 'Scene_Map' && !$gameMessage.isBusy()) {
                        SceneManager.push(Scene_Menu);
                        const menu = await waitFor(() => scene() === 'Scene_Menu', 5000);
                        await sleep(1500);
                        step('menu', menu);
                        SceneManager.pop();
                    }
                }
            } catch (e) {
                st.errors.push({ kind: 'check', message: String((e && e.message) || e).slice(0, 300), source: '' });
            }
            clearInterval(quietTimer);
            post({ phase: 'done', ok: !st.errors.length && st.steps.every((x) => x.ok), steps: st.steps, errors: st.errors });
        })();
    }

    // Перевод на экране — для строк, которые в файлах игры не меняются: защищённых (с ними сравнивает код
    // игры) и строк из кода плагинов (пункты настроек, подписи, реплики, которые плагин выводит сам). Их
    // подставляем только при выводе: текст рисуется (Bitmap.drawText), выводится с кодами (drawTextEx и его
    // ширина textSizeEx), реплика выводится в окно сообщений (перенос строк, setupTranslationWrap). Игра
    // внутри видит прежнюю строку — её
    // сравнения и логика не ломаются. Словарь — mimikin-tl.json рядом со страницей игры (собирает сервер)
    function setupTranslationDisplay() {
        if (!(window.__RPG && window.__RPG.tl)) return;
        let dict = null;
        try {
            // Сразу и до первого кадра: заголовок и меню рисуются из него с первого раза
            const xhr = new XMLHttpRequest();
            xhr.open('GET', 'mimikin-tl.json', false);
            xhr.send();
            if (xhr.status === 200) dict = JSON.parse(xhr.responseText);
        } catch (e) { dict = null; }
        // { words, images, saved } — словарь, разметки картинок с нарисованными подписями и переводы строк из
        // сохранения (прежний ответ — сам словарь)
        let images = [];
        let saved = { vars: new Map(), actors: new Map() };
        try {
            if (dict && dict.words && typeof dict.words === 'object') {
                images = Array.isArray(dict.images) ? dict.images : [];
                const s = dict.saved || {};
                saved = { vars: new Map(Object.entries(s.vars || {})), actors: new Map(Object.entries(s.actors || {})) };
                // Короткие формы названий (short): их рисует setupTranslationWrap, когда полное название в своё место не читается
                const short = dict.short && typeof dict.short === 'object' ? new Map(Object.entries(dict.short)) : null;
                if (short && short.size) window.__RPG.shortOf = (full) => short.get(full);
                dict = dict.words;
            }
        } catch (e) { dict = null; }
        // По ходу игры словарь пополняет ответ части (setupTranslationParts, words): пустой при старте — не повод не ставить подмену
        const play = window.__RPG.tlMode === 'play';
        if (!dict || (!play && !Object.keys(dict).length && !images.length && !saved.vars.size && !saved.actors.size)) return;
        // Одиночный знак не подменяем: MV рисует реплику по букве, и «光» стало бы «Light» посреди слова.
        // Промахи помним: строку счёта на экране рисуют каждый кадр
        // Словарь — Map: ключи вроде «constructor» не должны находить свойства объекта
        const words = new Map(Object.entries(dict));
        let misses = new Set();
        // Шаблоны («所持SP：%1» → «SP: %1»): нарисованная строка «所持SP：6» узнаётся по шаблону, значения — в перевод.
        // Сначала — дешёвая проверка: в строке есть самый длинный постоянный кусок шаблона
        const CJK2 = /[\u3040-\u30ff\u3400-\u9fff].*[\u3040-\u30ff\u3400-\u9fff]/;
        const templates = [];
        // Шаблон по ключу словаря — и для слов, что приходят с частью по ходу игры (addWords): иначе текст команды с «%1» узнавался
        // бы только целиком
        const addTemplate = (key, to) => {
            if (!/%\d/.test(key) || /%\d+%\d+/.test(key) || templates.length >= 3000) return;
            const parts = key.split(/%\d+/).filter(Boolean);
            const longest = parts.reduce((a, p) => (p.length > a.length ? p : a), '');
            // Хотя бы два японских знака в постоянной части («%1時%2分» — годится: шаблон узнаётся целиком, от начала до конца)
            if (!CJK2.test(parts.join('')) || !longest) return;
            // Все постоянные куски по одному знаку («%1時%2分», «%1は%2に») — подстановки только числа: иначе «%1は%2に»
            // подошёл бы к любой реплике с «は…に» и дал бы смесь языков
            const value = longest.length < 2 ? '([0-9\\uff10-\\uff19][0-9\\uff10-\\uff19.,:/ -]{0,11})' : '([\\s\\S]*?)';
            try {
                const re = new RegExp('^' + key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%(\d+)/g, () => value) + '$');
                const order = (key.match(/%\d+/g) || []).map((x) => Number(x.slice(1)));
                templates.push({ key, re, order, to, longest });
            } catch (e) { /* такой шаблон — мимо */ }
        };
        for (const [key, to] of words) addTemplate(key, to);
        // Склейка из переводимых кусков: «ソウタと時間を過ごす（ソウタの家）», «攻撃力：», «― 武器 ―». Режем по скобкам,
        // двоеточиям, тире, косым и пробелам; переводим, только если переведён каждый японский кусок — иначе
        // смесь языков хуже оригинала. Кусок из одного знака — только если рядом не просто «。» («服。»)
        const SEP = /([\s\u2000-\u206f\u2190-\u27bf\u3000-\u303f\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff65:;,.!?()\[\]{}<>\/\\|~^=+*#&%'"`-]+)/;
        const CJK = /[\u3040-\u30ff\u3400-\u9fff]/;
        const PUNCT_ONLY = /^[\s。、，．,.!?！？]*$/;
        const bySegments = (text) => {
            const parts = text.split(SEP);
            if (parts.length < 2) return null;
            const marks = parts.filter((p, i) => i % 2 === 1).join('');
            let found = 0;
            const out = parts.map((p, i) => {
                if (i % 2 === 1 || !p || !CJK.test(p)) return p;
                if (p.length < 2 && PUNCT_ONLY.test(marks)) return null;
                const t = words.get(p);
                if (t === undefined) return null;
                found++;
                return t;
            });
            return found && !out.includes(null) ? out.join('') : null;
        };
        const tr = (text) => {
            if (typeof text !== 'string' || text.length < 2 || misses.has(text)) return text;
            const hit = words.get(text);
            if (hit !== undefined) return hit;
            const trimmed = text.trim();
            if (trimmed !== text && trimmed.length >= 2 && words.has(trimmed)) return text.replace(trimmed, () => words.get(trimmed));
            if (text.length <= 300) {
                for (const tpl of templates) {
                    if (!text.includes(tpl.longest)) continue;
                    const m = tpl.re.exec(text);
                    if (!m) continue;
                    const values = {};
                    tpl.order.forEach((n, i) => { values[n] = m[i + 1]; });
                    // Значение — целое слово: и из одного знака («昼») переводится
                    return tpl.to.replace(/%(\d+)/g, (all, n) => (values[n] !== undefined ? (words.get(values[n]) ?? tr(values[n])) : all));
                }
                const joined = bySegments(text);
                if (joined !== null) return joined;
            }
            // Промахи помним; строки, меняющиеся каждый кадр (счёт, таймер), переполняют — тогда заново
            if (misses.size >= 5000) misses = new Set();
            misses.add(text);
            return text;
        };
        window.__RPG.translateText = tr;
        // Перевод текста команд плагинов части (уведомления, журнал, надписи на картинках): сервер отдаёт его с частью по ходу игры
        window.__RPG.addWords = (more) => {
            if (!more || typeof more !== 'object') return;
            let added = 0;
            for (const [key, to] of Object.entries(more)) {
                if (typeof to !== 'string' || words.get(key) === to) continue;
                words.set(key, to);
                added++;
                const tpl = /%\d/.test(key) ? templates.find((x) => x.key === key) : null;
                if (tpl) tpl.to = to; else addTemplate(key, to);
            }
            if (added) { misses = new Set(); back = null; }
        };
        // Обратно — японская строка по переводу: надпись над NPC меряет по ней своё место (setupTranslationLabels). Перевод в
        // заметке события — без «<>», с неразрывными пробелами, коды цвета плагин уже снял; обратный словарь — по первому запросу
        let back = null;
        const plainOf = (s) => String(s).replace(/[\\\x1b][A-Za-z]+\[\d*\]/g, '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
        window.__RPG.originalOf = (shown) => {
            if (!back) {
                back = new Map();
                for (const [key, to] of words) { const k = plainOf(to); if (k && !back.has(k)) back.set(k, key); }
            }
            return back.get(plainOf(shown));
        };
        // Ключ картинки — путь без расширения в одном виде: «img/pictures/a/b» (обратные косые, «./», %-кодировка,
        // регистр: игры собирают под Windows, где «Pictures» и «pictures» — одно)
        const keyOf = (s, url = false) => {
            let key = String(s || '').replace(/\\/g, '/').replace(/\/{2,}/g, '/').replace(/^\.\//, '');
            if (url) key = key.replace(/[?#].*$/, '');      // в адресе «?» и «#» — уже не имя файла (имя закодировано)
            key = key.replace(/\.(png|png_|rpgmvp)$/i, '');
            try { key = decodeURIComponent(key); } catch (e) { /* имя без кодировки */ }
            return key.toLowerCase();
        };
        const byPath = new Map(images.map((im) => [keyOf(im.path), im]));
        // Заплатка подписи (services/pictures.js): картинка вдвое выше места надписи — сверху новые пиксели, снизу
        // маска «где заменить». Заменяются только пиксели надписи, соседние заплатки друг другу не мешают.
        // Загружаем сразу, вместе со словарём: к показу картинки они уже готовы
        const patches = new Map();
        const loaded = new Map();       // уже загруженные: с ними перерисовка — сразу, в том же кадре
        const loadPatch = (url) => {
            if (!patches.has(url)) {
                patches.set(url, new Promise((resolve) => {
                    try {
                        const img = new Image();
                        img.onload = () => { loaded.set(url, img); resolve(img); };
                        img.onerror = () => resolve(null);
                        img.src = url;
                    } catch (e) { resolve(null); }
                }));
            }
            return patches.get(url);
        };
        for (const im of images) for (const l of im.labels || []) if (l.patch && tr(l.text) !== l.text) loadPatch(l.patch);
        const applyPatch = (ctx, img, pb) => {
            const [px, py, pw, ph] = pb;
            const c = document.createElement('canvas');
            c.width = pw;
            c.height = ph * 2;
            const cx = c.getContext('2d');
            cx.drawImage(img, 0, 0);
            const src = cx.getImageData(0, 0, pw, ph * 2).data;
            const cur = ctx.getImageData(px, py, pw, ph);
            const d = cur.data;
            const n = pw * ph * 4;
            for (let i = 0; i < n; i += 4) {
                if (src[n + i + 3] > 127) { d[i] = src[i]; d[i + 1] = src[i + 1]; d[i + 2] = src[i + 2]; d[i + 3] = src[i + 3]; }
            }
            ctx.putImageData(cur, px, py);
            // Цвет фона под надписью после стирания — среднее заменённых пикселей: по нему решаем, читается ли заливка (contrastOk)
            let r = 0; let g = 0; let b = 0; let a = 0; let k = 0;
            for (let i = 0; i < n; i += 4) if (src[n + i + 3] > 127) { r += src[i]; g += src[i + 1]; b += src[i + 2]; a += src[i + 3]; k++; }
            return k ? [r / k, g / k, b / k, a / k] : null;
        };
        // Контраст двух цветов (как WCAG: 1 — одинаковые, 21 — чёрный и белый); цвет — «#rrggbb» или [r, g, b]
        const rgbOf = (c) => (Array.isArray(c) ? c : /^#[0-9a-f]{6}$/i.test(String(c)) ? [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) : null);
        const contrastOf = (x, y) => {
            const lum = (c) => {
                const v = c.slice(0, 3).map((u) => { const t = u / 255; return t <= 0.03928 ? t / 12.92 : ((t + 0.055) / 1.055) ** 2.4; });
                return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
            };
            const [lo, hi] = [lum(x), lum(y)].sort((p, q) => p - q);
            return (hi + 0.05) / (lo + 0.05);
        };
        // Перевод в место подписи: шрифт меньше, до половины; две строки, если высота надписи их вмещает;
        // сжатие по ширине — не сильнее 80%; не влезло и так — короткая форма названия. Не влезает ничего — null: подпись остаётся как в игре
        // (стёртая и сжатая до 28% надпись читалась хуже оригинала). measure(текст, размер) — ширина; → { lines, size }
        const FIT_MIN = 0.5;
        const FIT_SQUEEZE = 0.8;
        const LINE = 1.15;              // высота строки к шрифту, когда строк две
        const fitLabel = (measure, text, { width, height, size0, two = true, shortOf = null }) => {
            // Не крупнее оригинала: у мелкой надписи (меньше 8 px) нижний предел — она сама
            const min = Math.min(size0, Math.max(8, Math.ceil(size0 * FIT_MIN)));
            const oneLine = (t) => {
                for (let s = size0; s >= min; s--) if (measure(t, s) <= width) return { lines: [t], size: s };
                return null;
            };
            // Две строки: разрез по пробелу, при котором длинная половина короче всего
            const twoLines = (t) => {
                if (!two || !(height >= 2 * LINE * min)) return null;
                const words = t.split(' ');
                if (words.length < 2) return null;
                let best = null;
                for (let i = 1; i < words.length; i++) {
                    const pair = [words.slice(0, i).join(' '), words.slice(i).join(' ')];
                    const w = Math.max(measure(pair[0], size0), measure(pair[1], size0));
                    if (!best || w < best.w) best = { pair, w };
                }
                for (let s = Math.min(size0, Math.floor(height / (2 * LINE))); s >= min; s--) {
                    if (Math.max(measure(best.pair[0], s), measure(best.pair[1], s)) <= width) return { lines: best.pair, size: s };
                }
                // Шрифт уже самый мелкий — сжатие по ширине не сильнее 80%
                if (Math.max(measure(best.pair[0], min), measure(best.pair[1], min)) * FIT_SQUEEZE <= width) return { lines: best.pair, size: min };
                return null;
            };
            const pick = (t) => {
                const one = oneLine(t);
                const pair = twoLines(t);
                if (one && (!pair || one.size >= pair.size)) return one;
                if (pair) return pair;
                return measure(t, min) * FIT_SQUEEZE <= width ? { lines: [t], size: min } : null;
            };
            const full = pick(text);
            if (full) return full;
            const short = typeof shortOf === 'function' ? shortOf(text) : '';
            return typeof short === 'string' && short && short !== text ? pick(short) : null;
        };
        window.__RPG.fitLabel = fitLabel;
        // Шрифт подписи: шрифт самой игры, если в нём есть буквы перевода нормальной ширины, — подпись
        // выглядит как остальное меню игры; иначе наш (RpgTlFont). Есть ли буквы — замером: строка шрифтом игры с двумя разными
        // запасными шрифтами одной ширины, значит, запасной не понадобился. Японские шрифты держат кириллицу во всю клетку, как
        // иероглиф («Ж» шириной в «漢»), — такой не берём. Шрифт игры ещё не загрузился — замер честно скажет «нет»
        const fontFits = new Map();
        let probe = null;
        const gameFontHas = (family, text) => {
            const letters = [...new Set(String(text).replace(/[\s\d\u0000-\u0040\u005b-\u0060\u007b-\u00bf\u2000-\u206f]/g, ''))].join('').slice(0, 40);
            if (!letters) return true;
            const key = `${family}\n${letters}`;
            if (fontFits.has(key)) return fontFits.get(key);
            let ok = false;
            try {
                probe = probe || document.createElement('canvas').getContext('2d');
                const width = (font) => { probe.font = `40px ${font}`; return probe.measureText(letters).width; };
                const a = width(`${family}, serif`);
                const b = width(`${family}, monospace`);
                // Запасные шрифты этого браузера одинаковой ширины — отличить нельзя, считаем, что букв нет
                const tellable = Math.abs(width('serif') - width('monospace')) > 0.5;
                ok = tellable && Math.abs(a - b) <= 0.5 && a / [...letters].length < 0.8 * 40;
                const loaded = !document.fonts || typeof document.fonts.check !== 'function' || document.fonts.check(`40px ${family}`);
                if (loaded) fontFits.set(key, ok);
            } catch (e) { ok = false; }
            return ok;
        };
        // Стиль подписи: у найденной распознаванием — свой, у ручной разметки — общий для картинки
        const STYLE = ['color', 'outline', 'outlineWidth', 'bold', 'size'];
        const OURS = /^["']?RpgTl/;
        const draw = (bitmap, im, todo, imgs) => {
            const mz = typeof Utils !== 'undefined' && Utils.RPGMAKER_NAME === 'MZ';
            const prevFont = [bitmap.fontFace, bitmap.fontSize, bitmap.textColor, bitmap.outlineColor, bitmap.outlineWidth, bitmap.fontBold];
            const ownMake = Object.prototype.hasOwnProperty.call(bitmap, '_makeFontNameText') ? bitmap._makeFontNameText : null;
            let base = 'GameFont';
            try { if (mz && typeof $gameSystem !== 'undefined' && $gameSystem) base = $gameSystem.mainFontFace(); } catch (e) { /* шрифт по умолчанию */ }
            // Шрифт игры — без нашего впереди (setupTranslationFont ставит RpgTlFont первым и в mainFontFace)
            base = String(base).split(',').map((x) => x.trim()).filter((x) => x && !OURS.test(x)).join(', ') || 'GameFont';
            const family = base.split(',')[0].trim();
            const ctx = bitmap.context || bitmap._context;
            todo.forEach(({ l, to }, i) => {
                const st = Object.assign({}, im.style || {});
                for (const k of STYLE) if (l[k] !== undefined) st[k] = l[k];
                const pad = 3;
                const patched = imgs[i] && Array.isArray(l.patchBox);
                const box = patched ? l.patchBox : [l.x - pad, l.y - pad, l.w + pad * 2, l.h + pad * 2];
                // Кусок картинки — на случай, если нарисовать перевод не выйдет: тогда вернём оригинал
                let piece = null;
                try { piece = ctx && ctx.getImageData(box[0], box[1], box[2], box[3]); } catch (e) { piece = null; }
                try {
                    const face = gameFontHas(family, to) ? base : `RpgTlFont, ${base}`;
                    const bold = !!st.bold;
                    // Строка шрифта холста — своя на время рисования: MV не пишет «bold» (Bitmap._makeFontNameText без жирности), а обёртка
                    // setupTranslationFont поставила бы наши буквы впереди шрифта игры
                    bitmap._makeFontNameText = function() { return `${this.fontItalic ? 'italic ' : ''}${bold ? 'bold ' : ''}${this.fontSize}px ${face}`; };
                    bitmap.fontFace = face;
                    bitmap.fontBold = bold;
                    const size0 = st.size || Math.max(10, Math.round(l.h * 0.95));
                    bitmap.fontSize = size0;
                    let color = st.color || '#ffffff';
                    let outline = st.outline === null ? 'rgba(0, 0, 0, 0)' : st.outline || 'rgba(0, 0, 0, 0.85)';
                    let outlineWidth = st.outline === null ? 0 : st.outlineWidth != null ? st.outlineWidth : 4;
                    // Вертикальная надпись — перевод повёрнут и идёт вдоль столбца: место — его высота
                    const width = l.maxW || (l.vertical ? l.h : l.w);
                    // Ширину не узнать (плагин подменил замер) — считаем, что влезает: рисуем, как раньше
                    const measure = (t, s) => { bitmap.fontSize = s; const w = Number(bitmap.measureTextWidth(t)); return Number.isFinite(w) ? w : 0; };
                    // Две строки — только в высоту букв оригинала: строка списка в 36 px двух строк не вместит, а абзац сообщения — да
                    const height = l.vertical ? l.w : l.h;
                    const fit = typeof bitmap.measureTextWidth === 'function'
                        ? fitLabel(measure, to, { width, height, size0, two: !l.vertical, shortOf: window.__RPG.shortOf })
                        : { lines: [to], size: size0 };
                    // Не влезает даже мельче, в две строки и короткой формой — оригинал как был: не стираем
                    if (!fit) return;
                    bitmap.fontSize = fit.size;
                    bitmap.measureTextWidth(fit.lines[0]);   // шрифт годен — до стирания
                    const tone = patched ? applyPatch(ctx, imgs[i], l.patchBox) : (bitmap.clearRect(box[0], box[1], box[2], box[3]), null);
                    // Заливка почти сливается с фоном под ней (меньше 3:1) — белая с тёмной обводкой: цвет распознан неверно или фон
                    // после стирания другой. Прозрачный фон (слой без подложки) — не знаем, что под ним, оставляем как есть
                    const fill = rgbOf(color);
                    if (tone && tone[3] >= 128 && fill && contrastOf(fill, tone) < 3) {
                        color = '#ffffff';
                        outline = 'rgba(0, 0, 0, 0.85)';
                        outlineWidth = Math.max(outlineWidth, 4);
                    }
                    bitmap.textColor = color;
                    // Без обводки (null) — прозрачная: нулевую толщину холст пропускает и рисует прежнюю
                    bitmap.outlineColor = outline;
                    bitmap.outlineWidth = outlineWidth;
                    if (l.vertical && ctx) {
                        ctx.save();
                        try {
                            ctx.translate(l.x + l.w / 2, l.y + l.h / 2);
                            ctx.rotate(Math.PI / 2);
                            bitmap.drawText(fit.lines[0], -width / 2, -l.w / 2, width, l.w, 'center');
                        } finally { ctx.restore(); }
                    } else {
                        const x = l.align === 'center' ? l.x - (width - l.w) / 2 : l.x;
                        if (fit.lines.length === 1) bitmap.drawText(fit.lines[0], x, l.y, width, l.h, l.align || 'left');
                        else {
                            // Две строки — по середине места надписи
                            const lh = Math.round(fit.size * LINE);
                            const top = Math.round(l.y + l.h / 2 - lh);
                            fit.lines.forEach((t, j) => bitmap.drawText(t, x, top + j * lh, width, lh, l.align || 'left'));
                        }
                    }
                } catch (e) {
                    try {
                        if (ctx && piece) {
                            ctx.putImageData(piece, box[0], box[1]);
                            if (bitmap._setDirty) bitmap._setDirty(); else if (bitmap._baseTexture) bitmap._baseTexture.update();
                        }
                    } catch (e2) { /* как вышло */ }
                } finally {
                    [bitmap.fontFace, bitmap.fontSize, bitmap.textColor, bitmap.outlineColor, bitmap.outlineWidth, bitmap.fontBold] = prevFont;
                    if (ownMake) bitmap._makeFontNameText = ownMake; else delete bitmap._makeFontNameText;
                }
            });
        };
        const relabel = (bitmap, im) => {
            bitmap.__rpgLabels = true;
            bitmap.addLoadListener(() => {
                const todo = (im.labels || []).map((l) => ({ l, to: tr(l.text) })).filter((x) => typeof x.to === 'string' && x.to !== x.l.text);
                if (!todo.length) return;
                // Холст картинки — сейчас: спрайт игры берёт текстуру в следующем слушателе загрузки, и возьми он её
                // от самой картинки, а холст появись позже (у движка это новая текстура) — показывал бы оригинал
                try { void (bitmap.context || bitmap._context); } catch (e) { /* без холста — как получится */ }
                const urls = todo.map((x) => (x.l.patch && Array.isArray(x.l.patchBox) ? x.l.patch : null));
                // Заплатки уже загружены (их грузим вместе со словарём) или их нет — сразу; иначе — как загрузятся
                if (urls.every((u) => !u || loaded.has(u))) return draw(bitmap, im, todo, urls.map((u) => (u ? loaded.get(u) : null)));
                Promise.all(urls.map((u) => (u ? loadPatch(u) : null))).then((imgs) => draw(bitmap, im, todo, imgs)).catch(() => {});
            });
        };
        // Сохранение, сделанное до перевода: строки в переменных и имена, описания героев в нём — японские, а
        // события, которые их пишут, уже прошли. При загрузке подменяем тем же переводом, что дали бы события
        // теперь. Только точное совпадение со строкой игры; файл сохранения не трогаем
        const translateSaved = () => {
            const vars = typeof $gameVariables !== 'undefined' && $gameVariables && $gameVariables._data;
            if (Array.isArray(vars) && saved.vars.size) {
                vars.forEach((v, i) => { if (typeof v === 'string' && saved.vars.has(v)) vars[i] = saved.vars.get(v); });
            }
            const actors = typeof $gameActors !== 'undefined' && $gameActors && $gameActors._data;
            if (Array.isArray(actors) && saved.actors.size) {
                for (const a of actors) {
                    if (!a) continue;
                    for (const key of ['_name', '_nickname', '_profile']) {
                        if (typeof a[key] === 'string' && saved.actors.has(a[key])) a[key] = saved.actors.get(a[key]);
                    }
                }
            }
        };
        // Что игра нарисовала в оригинале, а словарь не знает («所持»+«金», собранное кодом на лету): строки собираем и бесплатно
        // сообщаем серверу (__RPG.tlScreen). Только японское и китайское письмо: у английского оригинала не отличить уже
        // переведённое. Числа — «%1»; строка нужна, если вне чисел ≥2 знаков письма (как у шаблонов выше: иначе «3日», счётчики и
        // таймеры забили бы список). Потолки: 300 за сеанс, 40 в запросе, не чаще раза в 20 с. Что принял владелец и перевёл
        // сервер, приходит ответом (words → addWords): слово появляется без перезапуска игры. Сбой молча: игре это не мешает
        const screen = (() => {
            const url = window.__RPG.tlScreen;
            if (!url || typeof fetch !== 'function') return null;
            let blockedUntil = 0;         // лимит сервера (429): час молчим, опрос тоже
            const NUMBER = /%\d+|[0-9\uff10-\uff19]+(?:[.,][0-9\uff10-\uff19]+)?/g;
            const tried = new Set();         // что уже разбирали: строку, что рисуют каждый кадр, разбираем один раз
            const sent = new Set();          // что собрано за сеанс
            const queue = [];
            let timer = null;
            let last = 0;
            let fails = 0;
            let pollFrom = 0;
            let pollTimer = null;
            const clean = (text) => {
                if (typeof text !== 'string' || text.length < 2 || text.length > 120 || text.indexOf('\n') >= 0 || !CJK.test(text)) return null;
                let n = 0;
                const line = text.replace(NUMBER, (m) => (m.charAt(0) === '%' ? m : '%' + (++n)));
                return CJK2.test(line.replace(/%\d+/g, '')) ? line : null;
            };
            const plan = (ms) => {
                if (timer) return;
                timer = setTimeout(() => {
                    timer = null;
                    const lines = queue.splice(0, 40);
                    last = Date.now();
                    send(lines);
                }, Math.max(ms, last + 20000 - Date.now()));
            };
            // Ответ ждёт принятое, но ещё не переведённое (wait): раз в 15 секунд до 10 минут спрашиваем, не готово ли
            const poll = () => {
                if (pollTimer || Date.now() < blockedUntil) return;
                if (!pollFrom) pollFrom = Date.now();
                if (Date.now() - pollFrom > 600000) { pollFrom = 0; return; }
                pollTimer = setTimeout(() => { pollTimer = null; send([]); }, 15000);
            };
            const send = (lines) => {
                let req = null;
                try {
                    req = fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lines }), keepalive: true });
                } catch (e) { req = null; }
                const failed = () => {
                    // Пять сбоев подряд (нет сервера, лимит) — больше не пробуем: игре это не нужно
                    if (++fails >= 5) { queue.length = 0; return; }
                    queue.unshift(...lines);
                    if (queue.length) plan(20000);
                };
                if (!req || typeof req.then !== 'function') return failed();
                req.then((r) => {
                    if (r.status === 429) { blockedUntil = Date.now() + 3600000; pollFrom = 0; queue.length = 0; return null; }
                    return r.ok ? r.json() : Promise.reject(new Error('screen'));
                }).then((answer) => {
                    if (answer === null) return;
                    fails = 0;
                    if (answer && answer.words && window.__RPG.addWords) window.__RPG.addWords(answer.words);
                    if (answer && answer.wait) poll(); else pollFrom = 0;
                    if (queue.length) plan(0);
                }).catch(failed);
            };
            return {
                see: (text) => {
                    if (typeof text !== 'string' || tried.has(text)) return;
                    // По ходу игры словарь пополняют части: пока он пуст, строки текста игры ещё не пришли и тратили бы потолок зря
                    if (play && !words.size) return;
                    if (Date.now() < blockedUntil) return;
                    if (tried.size >= 5000) tried.clear();
                    tried.add(text);
                    const line = clean(text);
                    if (!line || sent.has(line) || sent.size >= 300) return;
                    sent.add(line);
                    queue.push(line);
                    plan(5000);
                },
            };
        })();
        const patch = (proto, name, collect) => {
            const orig = proto && proto[name];
            if (typeof orig !== 'function' || orig.__rpgTl) return;
            proto[name] = function(text) {
                let shown = text;
                try { shown = tr(text); } catch (e) { shown = text; }
                if (shown === text && collect && screen) { try { screen.see(text); } catch (e) { /* сбор — не повод ронять рисование */ } }
                if (shown === text) return orig.apply(this, arguments);
                const args = Array.prototype.slice.call(arguments);
                args[0] = shown;
                return orig.apply(this, args);
            };
            proto[name].__rpgTl = true;
        };
        // Строка латиницей в переменной, что показывает «\V[n]» (английская игра пишет так цель задания, место): в переменной и
        // сохранении — оригинал (с ним сравнивают события), на экране — перевод из словаря. Подмена — до кодов движка, перевод
        // вставляется буквами (обратная косая — двойной); «\\V[n]» (косая буквой и «V[n]») — не переменная, его не трогаем
        const patchVars = () => {
            const orig = Window_Base.prototype.convertEscapeCharacters;
            if (typeof orig !== 'function' || orig.__rpgTlVars) return;
            Window_Base.prototype.convertEscapeCharacters = function(text) {
                // Строка с кодом имени («Talk to \N[3]»), которую окно плагина сначала раскрывает, а рисует потом через drawText (цель
                // задания DestinationWindow): строку с готовым именем словарь не узнает — переводим до раскрытия. Реплики (Window_Message)
                // — нет: их переводят данные игры, а не словарь экрана
                if (typeof text === 'string' && /\\[NP]\[\d+\]/i.test(text) && text.indexOf('\n') < 0 &&
                    !(typeof Window_Message !== 'undefined' && this instanceof Window_Message)) {
                    try { const to = tr(text); if (typeof to === 'string') text = to; } catch (e) { /* строка — как есть */ }
                }
                if (typeof text === 'string' && /\\V\[\d+\]/i.test(text) && typeof $gameVariables !== 'undefined' && $gameVariables) {
                    try {
                        text = text.replace(/(\\+)V\[(\d+)\]/gi, (all, slash, n) => {
                            if (slash.length % 2 === 0) return all;
                            const value = $gameVariables.value(Number(n));
                            const to = typeof value === 'string' && value.length >= 2 ? tr(value) : value;
                            return typeof to === 'string' && to !== value ? slash.slice(1) + to.replace(/\\/g, '\\\\') : all;
                        });
                    } catch (e) { /* строка — как есть */ }
                }
                return orig.apply(this, arguments.length > 1 ? [text, ...Array.prototype.slice.call(arguments, 1)] : [text]);
            };
            Window_Base.prototype.convertEscapeCharacters.__rpgTlVars = true;
        };
        const apply = () => {
            if (typeof Bitmap !== 'undefined') patch(Bitmap.prototype, 'drawText', true);
            if (typeof Window_Base !== 'undefined') {
                patch(Window_Base.prototype, 'drawTextEx', true);
                patchVars();
                patch(Window_Base.prototype, 'textSizeEx');     // MZ: ширина окна — по тому же тексту
                // Ширина подписи — переведённой: плагин ставит число сразу за подписью по её ширине
                // («攻撃力レベル：» + «1» → «Attack Level:1», а не «Attack Leve1:»)
                patch(Window_Base.prototype, 'textWidth');
            }
            if (typeof Bitmap !== 'undefined') patch(Bitmap.prototype, 'measureTextWidth');
            // DTextPicture (MV и MZ): текст надписи на картинке — из команды плагина, он раскрывает коды и рисует его по букве, так что
            // целую строку на холсте не узнать. Подменяем текст, когда команда его передаёт. Плагин хранит текст в картинке, и перевод
            // попадает в сохранение: картинка, открытая в момент сохранения, после смены языка покажет прежний перевод, пока команда
            // не придёт снова. Вернуть оригинал в сохранение нельзя: готовый текст плагин собирает своей внутренней функцией
            if (typeof Game_Screen !== 'undefined') patch(Game_Screen.prototype, 'setDTextPicture');
            if ((saved.vars.size || saved.actors.size) && typeof DataManager !== 'undefined' &&
                typeof DataManager.extractSaveContents === 'function' && !DataManager.extractSaveContents.__rpgTl) {
                const extract = DataManager.extractSaveContents;
                DataManager.extractSaveContents = function() {
                    const result = extract.apply(this, arguments);
                    try { translateSaved(); } catch (e) { /* сохранение — как есть */ }
                    return result;
                };
                DataManager.extractSaveContents.__rpgTl = true;
            }
            // Картинка с нарисованными подписями (разметка с сервера): при загрузке стираем подписи в памяти и
            // пишем перевод тем же цветом и обводкой. Файл игры не меняется — меняется только картинка в памяти.
            // Картинку узнаём и по папке с именем (loadBitmap), и по адресу: плагины грузят и так (MZ — loadBitmapFromUrl,
            // MV — loadNormalBitmap); одна картинка перерисовывается один раз (__rpgLabels)
            const hook = (name, keyFrom) => {
                const orig = ImageManager[name];
                if (typeof orig !== 'function' || orig.__rpgTl) return;
                ImageManager[name] = function() {
                    const bitmap = orig.apply(this, arguments);
                    try {
                        const im = byPath.get(keyFrom.apply(null, arguments));
                        if (im && bitmap && !bitmap.__rpgLabels && typeof bitmap.addLoadListener === 'function') relabel(bitmap, im);
                    } catch (e) { /* картинка — как есть */ }
                    return bitmap;
                };
                ImageManager[name].__rpgTl = true;
            };
            if (images.length && typeof ImageManager !== 'undefined') {
                hook('loadBitmap', (folder, filename) => keyOf(String(folder || '') + String(filename || '')));
                hook('loadBitmapFromUrl', (url) => keyOf(url, true));
                hook('loadNormalBitmap', (url) => keyOf(url, true));
            }
        };
        apply();
        // Плагины ставят свои drawTextEx позже — оборачиваем и их
        const timer = setInterval(apply, 500);
        setTimeout(() => clearInterval(timer), 30000);
    }

    // Шрифт переведённого текста. В японских шрифтах кириллица «полноширинная», как иероглифы, — русские
    // буквы стоят вразрядку; латиница там тоже бывает так себе. Латиница и кириллица — M PLUS Rounded 1c
    // (округлый, как большинство японских игровых шрифтов; OFL), всё остальное — шрифтом игры: у нашего
    // шрифта unicode-range только эти буквы, и японское в окне остаётся как было. Шрифт ставим первым в
    // списке шрифтов окна (MV — standardFontFace, MZ — mainFontFace), загружаем сразу при старте
    function setupTranslationFont() {
        if (!(window.__RPG && window.__RPG.tl) || typeof FontFace === 'undefined' || !document.fonts) return;
        const FAMILY = 'RpgTlFont';
        // Тот же шрифт для холстов вне окон (Bitmap, см. apply) — только буквы перевода: кириллица, латиница со
        // знаками (ä, é, ß), «» и неразрывный пробел. Цифры, ASCII и японское там остаются шрифтом игры (счёт, полоски)
        const LETTERS = 'RpgTlLetters';
        const CYRILLIC = 'U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116';
        const faces = [
            [FAMILY, 'mplus-rounded-1c-latin-500.woff2', 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+2000-206F, U+2074, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD'],
            [FAMILY, 'mplus-rounded-1c-cyrillic-500.woff2', CYRILLIC],
            [LETTERS, 'mplus-rounded-1c-latin-500.woff2', 'U+00A0, U+00AB, U+00BB, U+00C0-00D6, U+00D8-00F6, U+00F8-00FF, U+0152-0153'],
            [LETTERS, 'mplus-rounded-1c-cyrillic-500.woff2', CYRILLIC],
        ];
        for (const [family, file, range] of faces) {
            try {
                const face = new FontFace(family, `url(/fonts/${file})`, { unicodeRange: range });
                document.fonts.add(face);
                face.load().catch(() => {});
            } catch (e) { /* без шрифта — шрифтом игры */ }
        }
        // Наш шрифт — первым. Плагин, что обернул шрифт игры уже после нас, ставит свой впереди («Meiryo, RpgTlFont, …» у AminaUI:
        // шаг раз в 500 мс пришёлся между загрузкой движка и плагина, и обёртка плагина легла снаружи нашей), — и кириллицу рисовал его
        // шрифт. Раньше список, где наш уже был, оставался как есть; теперь наш переставляем вперёд, а следующий шаг оборачивает и обёртку
        // плагина (проверка: порядок зависел от того, чья обёртка раньше)
        const first = (f) => {
            if (typeof f !== 'string') return f;
            const list = f.split(',').map((x) => x.trim());
            const at = list.findIndex((x) => x.replace(/["']/g, '') === FAMILY);
            if (at === 0) return f;
            if (at < 0) return `${FAMILY}, ${f}`;
            list.splice(at, 1);
            return [FAMILY, ...list.filter(Boolean)].join(', ');
        };
        const prefix = (orig) => function() { return first(orig.apply(this, arguments)); };
        const apply = () => {
            if (typeof Window_Base !== 'undefined' && Window_Base.prototype.standardFontFace && !Window_Base.prototype.standardFontFace.__rpgTl) {
                Window_Base.prototype.standardFontFace = prefix(Window_Base.prototype.standardFontFace);
                Window_Base.prototype.standardFontFace.__rpgTl = true;
            }
            // Окна со своим standardFontFace (YEP_MessageCore у Window_Message, Window_ChoiceList, Window_NameBox и похожие): без
            // нашего шрифта впереди у них из него только буквы (unicode-range), а пробелы и знаки — шрифтом игры, и между словами
            // широкие промежутки
            if (typeof Window_Base !== 'undefined') {
                for (const name of Object.getOwnPropertyNames(window)) {
                    if (!/^Window_/.test(name)) continue;
                    let proto = null;
                    try { proto = typeof window[name] === 'function' ? window[name].prototype : null; } catch (e) { proto = null; }
                    if (!proto || !Object.prototype.hasOwnProperty.call(proto, 'standardFontFace')) continue;
                    const own = proto.standardFontFace;
                    if (typeof own === 'function' && !own.__rpgTl) {
                        proto.standardFontFace = prefix(own);
                        proto.standardFontFace.__rpgTl = true;
                    }
                }
            }
            if (typeof Game_System !== 'undefined' && Game_System.prototype.mainFontFace && !Game_System.prototype.mainFontFace.__rpgTl) {
                Game_System.prototype.mainFontFace = prefix(Game_System.prototype.mainFontFace);
                Game_System.prototype.mainFontFace.__rpgTl = true;
            }
            // Холсты вне окон — надписи над NPC (TMNamePop), подписи плагинов — рисуют шрифтом холста (MV — GameFont,
            // MZ — sans-serif), и кириллица там та же, вразрядку. Строку шрифта холста MV и MZ собирают в _makeFontNameText
            // («Bold 20px GameFont»; плагины, что её заменяют, — так же): в неё перед семейством — наши буквы. Сам fontFace
            // не трогаем: у плагинов бывает свой сеттер (MYTH_CGC_TextFormatPlus грузит по нему шрифт). Шрифт окна
            // (уже с RpgTlFont) — как есть. Плагин заменил сборку после нас — оборачиваем и его
            if (typeof Bitmap !== 'undefined' && typeof Bitmap.prototype._makeFontNameText === 'function' && !Bitmap.prototype._makeFontNameText.__rpgTl) {
                const make = Bitmap.prototype._makeFontNameText;
                Bitmap.prototype._makeFontNameText = function() {
                    const font = make.apply(this, arguments);
                    if (typeof font !== 'string' || font.includes('RpgTl')) return font;
                    const size = /(?:^|\s)\d+(?:\.\d+)?(?:px|pt|em|rem|%)(?:\/\S+)?\s+/.exec(font);
                    if (!size) return font;
                    const at = size.index + size[0].length;
                    return `${font.slice(0, at)}${LETTERS}, ${font.slice(at)}`;
                };
                Bitmap.prototype._makeFontNameText.__rpgTl = true;
            }
        };
        apply();
        const timer = setInterval(apply, 500);
        setTimeout(() => clearInterval(timer), 30000);
    }

    // Надписи над событиями карты (TMNamePop: «<namePop:…>» в заметке события, сервер переводит её в данных). Перевод
    // длиннее японского, а плагин сжимает надпись только по своему холсту (160): соседние надписи в одном ряду наезжали
    // друг на друга («Наблюдатель» и «Стратег» через клетку). Место надписи — до ближайшей надписи её ряда (у обеих ширина
    // не больше расстояния между ними — не наедут), но не меньше, чем занимала японская (наезжала она — перевод наезжает
    // не больше), японской не знаем — не меньше клетки; не шире холста. Не влезла — шрифт меньше, до 70%; остаток холст
    // сожмёт по этому месту. Надпись без перевода (японская) — как у игры.
    // Класс надписи плагин наружу не отдаёт: берём его у первой созданной надписи, и все надписи рисуются заново
    function setupTranslationLabels() {
        if (!(window.__RPG && window.__RPG.tl)) return;
        // Буквы перевода; × и ÷ — не буквы («♥×0» — надпись самой игры)
        const LETTER = /[A-Za-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u024F\u0400-\u04FF]/;
        const CODES = /[\\\x1b][A-Za-z]+\[\d*\]/g;
        const GAP = 6;      // зазор между соседями: обводка выходит за букву на пару пикселей с каждой стороны
        const tile = () => (typeof $gameMap !== 'undefined' && $gameMap && typeof $gameMap.tileWidth === 'function' ? $gameMap.tileWidth() : 48);
        // Место до соседей. Середина надписи — клетка персонажа и сдвиг из метки («<namePop:宿屋 12,-8>» — строки)
        const roomOf = (pop) => {
            const bmp = pop.bitmap;
            let room = Infinity;
            const host = pop.parent && pop.parent._character;
            if (!host || typeof $gameMap === 'undefined' || !$gameMap || typeof $gameMap.events !== 'function') return room;
            const tw = $gameMap.tileWidth();
            const th = $gameMap.tileHeight();
            const at = (c) => [c._realX * tw + (Number(c._namePopX) || 0), c._realY * th + (Number(c._namePopY) || 0)];
            const [x, y] = at(host);
            const all = $gameMap.events().concat(typeof $gamePlayer !== 'undefined' && $gamePlayer ? [$gamePlayer] : []);
            for (const c of all) {
                if (!c || c === host || !c._namePop || (typeof c.isTransparent === 'function' && c.isTransparent())) continue;
                const [cx, cy] = at(c);
                if (Math.abs(cy - y) >= bmp.height) continue;     // другой ряд — не наедут
                room = Math.min(room, Math.abs(cx - x) - GAP);
            }
            return room;
        };
        // Ширина японской строки шрифтом холста — мимо перевода на экране: он измерил бы перевод
        const widthOf = (bmp, s) => {
            const ctx = bmp.context || bmp._context;
            if (!ctx || typeof ctx.measureText !== 'function' || typeof bmp._makeFontNameText !== 'function') return bmp.measureTextWidth(s);
            ctx.save();
            try {
                ctx.font = bmp._makeFontNameText();
                return ctx.measureText(s).width;
            } finally { ctx.restore(); }
        };
        const fit = (proto) => {
            const refresh = proto.refresh;
            proto.refresh = function(text) {
                const bmp = this.bitmap;
                if (!bmp || typeof text !== 'string' || typeof bmp.measureTextWidth !== 'function') return refresh.apply(this, arguments);
                // Размер плагина помним: следующая надпись этого спрайта — снова им
                if (!this.__rpgPopSize) this.__rpgPopSize = bmp.fontSize;
                const base = this.__rpgPopSize;
                bmp.fontSize = base;
                const rpg = window.__RPG;
                const plain = text.replace(CODES, '');
                let shown = plain;
                try { if (typeof rpg.translateText === 'function') shown = rpg.translateText(plain); } catch (e) { shown = plain; }
                if (!LETTER.test(shown)) return refresh.apply(this, arguments);
                let room = 0;
                try {
                    // Японская строка: защищённую холст сам покажет переводом — она и есть; переведённую в данных — по словарю
                    const original = shown !== plain ? plain : typeof rpg.originalOf === 'function' ? rpg.originalOf(plain) : undefined;
                    const before = typeof original === 'string' ? widthOf(bmp, original.replace(CODES, '')) : tile();
                    room = Math.min(bmp.width, Math.max(roomOf(this), before));
                } catch (e) { room = 0; }
                if (!(room > 0)) return refresh.apply(this, arguments);
                const min = Math.max(8, Math.round(base * 0.7));
                while (bmp.fontSize > min && bmp.measureTextWidth(plain) > room) bmp.fontSize -= 1;
                // Плагин ставит текст и подложку по центру холста по их ширине: на это рисование ширина — не больше места
                const KEYS = ['measureTextWidth', 'drawText'];
                const own = KEYS.map((k) => Object.getOwnPropertyDescriptor(bmp, k));
                const measure = bmp.measureTextWidth;
                const draw = bmp.drawText;
                bmp.measureTextWidth = function() { return Math.min(measure.apply(this, arguments), room); };
                bmp.drawText = function(t, x, y, maxWidth, lineHeight, align) {
                    if (maxWidth > room) {
                        if (align === 'center') x += (maxWidth - room) / 2;
                        else if (align === 'right') x += maxWidth - room;
                        maxWidth = room;
                    }
                    return draw.call(this, t, x, y, maxWidth, lineHeight, align);
                };
                try { return refresh.apply(this, arguments); } finally {
                    KEYS.forEach((k, i) => { if (own[i]) Object.defineProperty(bmp, k, own[i]); else delete bmp[k]; });
                }
            };
            proto.refresh.__rpgTl = true;
        };
        const apply = () => {
            if (typeof Sprite_Character === 'undefined') return;
            const update = Sprite_Character.prototype.updateNamePop;
            if (typeof update !== 'function' || update.__rpgTl) return;
            Sprite_Character.prototype.updateNamePop = function() {
                const result = update.apply(this, arguments);
                const pop = this._namePopSprite;
                const proto = pop && Object.getPrototypeOf(pop);
                if (proto && typeof proto.refresh === 'function' && !proto.refresh.__rpgTl) {
                    fit(proto);
                    // Надписи, нарисованные до нас, — заново, уже по месту
                    try {
                        for (const c of $gameMap.events().concat([$gamePlayer])) if (c && typeof c.requestNamePop === 'function') c.requestNamePop();
                    } catch (e) { /* остаются как нарисованы */ }
                }
                return result;
            };
            Sprite_Character.prototype.updateNamePop.__rpgTl = true;
        };
        apply();
        const timer = setInterval(apply, 500);
        setTimeout(() => clearInterval(timer), 30000);
    }

    // Перевод по ходу игры (window.__RPG.tlMode 'play', services/translate.js part). У большой локации при входе переведено
    // только то, что видно сразу, а общее событие, которое карты не зовут, не переводится, пока до него не дойдёт игра. Перед
    // репликой, что ещё в оригинале (101 и её строки 401 — с выбором 102 сразу за ними, выбор 102, бегущий текст 105),
    // интерпретатор ждёт: сервер отдаёт её событие с переводом («mimikin-tl/part/Map012.E7.json» — все страницы события карты,
    // «CE45» — общее), ответ ложится в те же списки команд, что в $dataMap / $dataCommonEvents, — переведены и эта реплика, и
    // следующие запуски события. Ждём в executeCommand, а не в command101: его заменяют плагины сообщений (YEP_MessageCore и
    // др.), а executeCommand, вернувший false, MV и MZ повторяют в следующем кадре с той же команды. Часть узнаём по самому
    // списку (интерпретатор знает событие карты, но не номер общего); события карты-шаблона (TemplateEvent) — тоже части.
    // Список не из данных игры (плагины) — не ждём; копия из сохранения (сейв или момент посреди события) — тоже: следующий
    // запуск события уже из живого списка. Сбой, 404, срок вышел — реплика в оригинале, игра идёт дальше.
    // Часть спрашиваем заранее, а не на первой реплике: событие карты — когда интерпретатор его начал (setup; заголовок run — игрок
    // уже в нём), общие события, что оно зовёт (117), и события рядом с игроком на большой карте (__RPG.tlBig) — ранним запросом
    // (soon): сервер ставит их вперёд очереди и отвечает сразу. Реплика ждёт уже начатый запрос. Готовые при открытии страницы части
    // (__RPG.tlDone) не спрашиваем вовсе
    function setupTranslationParts() {
        const cfg = window.__RPG;
        if (!(cfg && cfg.tl && cfg.tlMode === 'play') || typeof fetch !== 'function') return;
        // Дольше реплику не держим (1,5 с, потом оригинал): перевод приходит и со следующими репликами
        const WAIT_MS = 1500;
        const HINT_MS = 1000;      // «Перевожу…» — только если ждём заметно
        const FETCH_MS = 15000;    // опоздавший ответ ещё годится следующим репликам (сервер держит часть не дольше 3 с)
        const CALM_MS = 30000;     // часть, что уже держала реплику, снова держит не раньше: недопереведённая сцена не встаёт на каждой
        const AGAIN_MS = 3000;     // ... а одну часть спрашиваем не чаще (и в фоне, и после сбоя)
        const NEAR = 8;            // события рядом с игроком на большой карте: в стольких клетках,
        const NEAR_MS = 5000;      // ... не чаще раза в столько
        const SOON_MAX = 5;        // ... и не больше стольких ранних запросов за раз (и вызовов 117 одного события)
        const ready0 = new Set(Array.isArray(cfg.tlDone) ? cfg.tlDone : []);
        const big = new Set(Array.isArray(cfg.tlBig) ? cfg.tlBig : []);
        // Японские (китайские) знаки — реплика ещё в оригинале. Оригинал другим письмом (tlSrc 'other') по знакам не узнать:
        // такую часть спрашиваем, пока сервер не скажет «всё переведено» (left 0)
        const CJK = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff66-\uff9f]/;
        const anyScript = cfg.tlSrc === 'other';
        const SHOW = { 101: 401, 102: 0, 105: 405 };
        // Текст, что покажет команда: имя (MZ) и строки 101, выбор сразу за ними, варианты 102, строки 105
        const textAt = (list, i) => {
            const c = list[i];
            const p = (x) => (x && Array.isArray(x.parameters) ? x.parameters : []);
            const out = [];
            const choices = (x) => { if (Array.isArray(p(x)[0])) out.push(...p(x)[0]); };
            if (c.code === 101) out.push(p(c)[4]);
            if (c.code === 102) choices(c);
            let j = i + 1;
            while (SHOW[c.code] && list[j] && list[j].code === SHOW[c.code]) out.push(p(list[j++])[0]);
            if (c.code === 101 && list[j] && list[j].code === 102) choices(list[j]);
            return out.filter((s) => typeof s === 'string').join('\n');
        };
        // Реплика из таблицы плагина: в событии — заглушка, текст плагин берёт из своего файла при показе (ExternMessage — «\M[ключ]»,
        // по цепочке не глубже восьми; KNS_CsvReader — первая строка «_event_data_base_text_N[-M]» или «common_database_text_N[-M]»).
        // Оригинал ли это — по тексту, что покажет плагин (его же чтением). Не нашли (ключ из переменной, нет строки) — miss: такую
        // часть спрашиваем, пока сервер не скажет left 0
        const behind = (it, list, i) => {
            let text = textAt(list, i);
            let miss = false;
            const em = typeof $externMessage !== 'undefined' && $externMessage && typeof $externMessage.getValue === 'function' ? $externMessage : null;
            for (let d = 0; em && d < 8 && text.indexOf('\\M[') >= 0; d++) {
                text = text.replace(/\\M\[([^\]\n]*)\]/g, (all, k) => {
                    let v;
                    try { v = em.getValue(k.trim()); } catch (e) { v = undefined; }
                    if (typeof v === 'string') return v;
                    miss = true;
                    return '';
                });
            }
            const kns = typeof KNS_CsvReader !== 'undefined' && KNS_CsvReader ? KNS_CsvReader : null;
            const next = list[i + 1];
            const line = kns && list[i].code === 101 && next && next.code === 401 && Array.isArray(next.parameters) ? next.parameters[0] : null;
            if (typeof line === 'string') {
                const ev = kns.RE_MESSAGE_CALL instanceof RegExp ? kns.RE_MESSAGE_CALL.exec(line) : null;
                const ce = !ev && kns.RE_COMMON_CALL instanceof RegExp ? kns.RE_COMMON_CALL.exec(line) : null;
                const m = ev || ce;
                let a = m ? Math.floor(m[1]) : 0;
                let b = m ? Math.floor(m[2] || a) : -1;
                if (a > b && m) { const t = a; a = b; b = t; }
                for (let t = a; t <= b && t - a < 100; t++) {
                    let got = null;
                    try {
                        got = ev ? kns.getEventMessage(it._knsMessageMapId, it._eventId, it._knsPageIndex, t)
                            : it._knsCommonEventId >= 0 ? kns.getCommonMessage(it._knsCommonEventId, t) : null;
                    } catch (e) { got = null; }
                    if (Array.isArray(got) && typeof got[1] === 'string') text += `\n${got[1]}`;
                    else miss = true;
                }
            }
            return { text, miss };
        };
        const sameShape = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((c, i) => c && b[i] && c.code === b[i].code);
        // Ответ — в список по номеру команды, где код тот же; длина другая — ответ не про этот список. Из ответа берём только
        // то, что подставляет сервер (overlay): строки 401/405, имя 101 (MZ), варианты 102 и ветки 402, «переменная = 'текст'»
        // (122 со скриптом). Остальное — из живого списка: игра или плагин могли поменять его по ходу (скрипт правит
        // $dataCommonEvents[5].list[3].parameters), а ответ собран из файла на диске и вернул бы старое
        const TEXT_AT = { 101: [4], 401: [0], 405: [0], 102: [0], 402: [1], 122: [4] };
        const fill = (live, got) => {
            if (!sameShape(live, got)) return;
            for (let i = 0; i < live.length; i++) {
                const a = live[i].parameters;
                const b = got[i].parameters;
                const at = TEXT_AT[live[i].code];
                if (!at || !Array.isArray(a) || !Array.isArray(b) || (live[i].code === 122 && !(a[3] === 4 && b[3] === 4))) continue;
                for (const k of at) {
                    if (typeof a[k] === 'string' && typeof b[k] === 'string') a[k] = b[k];
                    else if (Array.isArray(a[k]) && Array.isArray(b[k]) && a[k].length === b[k].length) a[k] = b[k].slice();
                }
            }
        };
        // Список команд → часть { name, ev | ce }. Карту и общие события перебираем один раз на новый $dataMap /
        // $dataCommonEvents; списки прежней карты остаются узнаваемыми (событие дочитывается и после перехода)
        const partOf = new WeakMap();
        let mapSeen = null;
        let ceSeen = null;
        let tplSeen = null;
        const mapName = (id) => `Map${String(id).padStart(3, '0')}`;
        const indexEvents = (events, map) => events.forEach((ev, k) => {
            if (!ev || !Array.isArray(ev.pages)) return;
            const part = { name: `${map}.E${k}`, ev };
            for (const pg of ev.pages) if (pg && Array.isArray(pg.list)) partOf.set(pg.list, part);
        });
        // Карта-шаблон TemplateEvent (Triacontane; его ставят и под другим именем файла): её события игра берёт из
        // $dataTemplateEvents — события по шаблону, копии (EventReSpawn), вызовы шаблона. Номер — параметр TemplateMapId.
        // События второй карты-шаблона (TemplateMapSecId) плагин перенумеровывает — их сервер не найдёт (404, не ждём)
        let tpl;
        const template = () => {
            if (tpl === undefined) {
                const p = typeof $plugins !== 'undefined' && Array.isArray($plugins) ? $plugins.find((x) => x && x.status && x.parameters && /^\d+$/.test(String(x.parameters.TemplateMapId))) : null;
                tpl = p ? mapName(p.parameters.TemplateMapId) : null;
            }
            return tpl;
        };
        const index = () => {
            if (typeof $dataMap !== 'undefined' && $dataMap && $dataMap !== mapSeen && Array.isArray($dataMap.events) && typeof $gameMap !== 'undefined') {
                mapSeen = $dataMap;
                indexEvents($dataMap.events, mapName($gameMap.mapId()));
            }
            if (typeof $dataTemplateEvents !== 'undefined' && Array.isArray($dataTemplateEvents) && $dataTemplateEvents !== tplSeen && template()) {
                tplSeen = $dataTemplateEvents;
                indexEvents($dataTemplateEvents, template());
            }
            if (typeof $dataCommonEvents !== 'undefined' && Array.isArray($dataCommonEvents) && $dataCommonEvents !== ceSeen) {
                ceSeen = $dataCommonEvents;
                $dataCommonEvents.forEach((ce, k) => { if (ce && Array.isArray(ce.list)) partOf.set(ce.list, { name: `CE${k}`, ce }); });
            }
        };
        // Шаблон с заметкой события (IntegrateNote): у события карты своя копия шаблона — часть та же, номер знает событие
        const templateCopy = (it, list) => {
            if (it._depth > 0 || !(it._eventId > 0) || !template() || typeof $gameMap === 'undefined' || it._mapId !== $gameMap.mapId()) return null;
            const ge = $gameMap.event(it._eventId);
            const ev = ge && ge._templateId > 0 ? ge._templateEvent : null;
            if (!ev || !Array.isArray(ev.pages) || !ev.pages.some((pg) => pg && pg.list === list)) return null;
            const part = { name: `${template()}.E${ge._templateId}`, ev };
            for (const pg of ev.pages) if (pg && Array.isArray(pg.list)) partOf.set(pg.list, part);
            return part;
        };
        // Строки файлов реплик, что игра прочла один раз при запуске (ответ части — ext, services/translate.js externPart): значение
        // ячейки — каким его прочёл бы сам плагин из файла с переводом. Пишем в его таблицу в памяти: ExternMessage —
        // $externMessage._map[ключ][ячейка], KNS_CsvReader — $csvSheets[карта][событие][страница][строка][ячейка] и
        // $csvCommons[общее][строка][ячейка]; плагин читает их на каждой реплике. Каждая строка — с проверкой: нет таблицы, места
        // или там не текст (файл на диске уже не тот, что при запуске) — мимо. Без разбора файлов: на телефоне не встаёт
        const own = (o, k) => o !== null && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k);
        const extRow = (kind, at) => {
            if (kind === 'ExternMessage') {
                const map = typeof $externMessage !== 'undefined' && $externMessage ? $externMessage._map : null;
                return typeof at === 'string' && own(map, at) ? map[at] : null;
            }
            if (!Array.isArray(at) || !at.length) return null;
            let o = kind === 'KNS:sheet' ? (typeof $csvSheets !== 'undefined' ? $csvSheets : null)
                : kind === 'KNS:commonSheet' ? (typeof $csvCommons !== 'undefined' ? $csvCommons : null) : null;
            for (const k of at) o = own(o, String(k)) ? o[String(k)] : null;
            return Array.isArray(o) && o[0] === `$text${at[at.length - 1]}` ? o : null;
        };
        const applyExt = (ext) => {
            for (const x of ext) {
                if (!x || !Array.isArray(x.rows)) continue;
                for (const r of x.rows) {
                    try {
                        const row = Array.isArray(r) && Number.isInteger(r[1]) && r[1] >= 0 && typeof r[2] === 'string' ? extRow(x.kind, r[0]) : null;
                        if (row && typeof row[r[1]] === 'string') row[r[1]] = r[2];
                    } catch (e) { /* строка — как была */ }
                }
            }
        };
        // Ответ — во все списки части. Полный ответ (left 0) помним: та же часть в новых списках (карту загрузили снова, копия
        // шаблона у другого события) получает его без вопроса. Неполный не помним: свежая карта может быть переведена лучше
        const apply = (part, got) => {
            if (part.ev && Array.isArray(got.pages)) part.ev.pages.forEach((pg, k) => { if (pg && got.pages[k]) fill(pg.list, got.pages[k].list); });
            if (part.ce) fill(part.ce.list, got.list);
            if (Array.isArray(got.ext)) applyExt(got.ext);
            if (got.words && typeof cfg.addWords === 'function') { try { cfg.addWords(got.words); } catch (e) { /* текст команд — в оригинале */ } }
            part.got = got;
        };
        // Имя части → { done, got, busy, askedAt, heldAt, soon, soonAt }; soon — последний запрос ранний: сервер ответил, не дожидаясь
        // перевода, — реплика спросит сама
        const states = new Map();
        const stateOf = (part) => {
            let st = states.get(part.name);
            if (!st) states.set(part.name, (st = { done: ready0.has(part.name), got: null, busy: false, askedAt: 0, heldAt: 0, soon: false, soonAt: 0 }));
            return st;
        };
        // kind: run — игрок в этом событии сейчас (сервер переводит первые реплики сразу и ждёт только их), soon — ранний, '' — в фоне
        const ask = (part, st, kind = '') => {
            st.busy = true;
            st.askedAt = Date.now();
            st.soon = kind === 'soon';
            const ctl = typeof AbortController === 'function' ? new AbortController() : null;
            const stop = setTimeout(() => { if (ctl) ctl.abort(); }, FETCH_MS);
            fetch(`mimikin-tl/part/${part.name}.json`, { cache: 'no-store', signal: ctl ? ctl.signal : undefined, headers: kind ? { 'X-Mimikin-Part': kind } : undefined })
                .then((r) => (r.status === 404 ? { gone: true } : r.ok ? r.json() : null))
                .then((got) => {
                    // Такой части сервер не знает (перевод выключили, события нет) — больше не спрашиваем
                    if (!got || got.gone) { st.done = !!got; return; }
                    apply(part, got);
                    if (got.left === 0) { st.done = true; st.got = got; }
                })
                .catch(() => { /* реплика — в оригинале */ })
                .then(() => { clearTimeout(stop); st.busy = false; });
        };
        // Ждущий интерпретатор → { list, index, until }. Не в нём самом: интерпретатор карты уходит в сохранение
        const waits = new WeakMap();
        // Плагин, что в setup копирует список события (KNS_CsvReader — JsonEx.makeDeepCopy: свои команды он вставляет в копию), —
        // интерпретатор идёт по копии, её часть — по списку, что дали setup: интерпретатор → { src, copy, got } (не в нём самом, как
        // waits). Ответ ложится и в копию, пока она той же формы (fill), — реплика, что ждала, выходит переведённой
        const copies = new WeakMap();
        const copyOf = (it, list) => { const c = copies.get(it); return c && c.copy === list ? c : null; };
        const fillCopy = (part, cp) => {
            const got = part.got;
            if (part.ce && part.ce.list === cp.src) fill(cp.copy, got.list);
            if (part.ev && Array.isArray(got.pages)) part.ev.pages.forEach((pg, k) => { if (pg && pg.list === cp.src && got.pages[k]) fill(cp.copy, got.pages[k].list); });
        };
        // «Перевожу…» в углу, пока игра ждёт дольше HINT_MS. Ждущий интерпретатор отмечается каждый кадр (last): ушли из
        // сцены, открыли меню — надпись гаснет сама
        let since = 0;
        let last = 0;
        let ticker = 0;
        let hint = null;
        const showHint = (on) => {
            if (!hint) {
                if (!on || typeof document === 'undefined' || !document.body) return;
                const style = document.createElement('style');
                style.textContent = `
                    #_tl_wait { position: fixed; top: 15px; left: var(--rpg-cx, 50%); transform: translateX(-50%); z-index: 2147483630; padding: 7px 12px 7px 10px; white-space: nowrap; pointer-events: none; opacity: 0; transition: opacity .25s; }
                    #_tl_wait._show { opacity: 1; }
                    html._rpg_clean #_tl_wait { display: none !important; }
                `;
                document.head.appendChild(style);
                hint = document.createElement('div');
                hint.id = '_tl_wait';
                // Общая плашка и три золотых пикселя (setupUiLook), как «Загрузка игры…»
                hint.className = '_mk_plate _mk_dots';
                hint.textContent = T.tl_wait;
                document.body.appendChild(hint);
            }
            // Место в столбике С (stackCol) — когда строка появилась или ушла, а не каждые 200 мс
            if (hint.classList.contains('_show') === on) return;
            hint.classList.toggle('_show', on);
            stackCol();
        };
        const held = (now) => {
            if (now - last > 300) since = now;
            last = now;
            if (ticker) return;
            ticker = setInterval(() => {
                const t = Date.now();
                const on = t - last < 300;
                showHint(on && t - since >= HINT_MS);
                if (!on) { clearInterval(ticker); ticker = 0; }
            }, 200);
        };
        // true — команду пока не выполнять (ждём перевода её части)
        const hold = (it) => {
            const list = it._list;
            const c = list && list[it._index];
            if (!c || !(c.code in SHOW)) return false;
            index();
            const cp = partOf.get(list) ? null : copyOf(it, list);
            const part = partOf.get(list) || (cp && partOf.get(cp.src)) || templateCopy(it, list);
            if (!part) return false;
            const st = stateOf(part);
            if (st.got && part.got !== st.got) apply(part, st.got);
            if (cp && part.got && cp.got !== part.got) { cp.got = part.got; fillCopy(part, cp); }
            const now = Date.now();
            const w = waits.get(it);
            if (w) {
                waits.delete(it);
                // Эта же реплика ждёт: пока ответа нет и срок не вышел. Пришёл ответ или срок вышел — выполняем как есть. Ответил
                // ранний запрос — он перевода не ждал: спрашиваем, как спросила бы реплика
                if (w.list === list && w.index === it._index) {
                    if (!st.busy && st.soon && !st.done && now < w.until) ask(part, st, 'run');
                    if (st.busy && now < w.until) { waits.set(it, w); held(now); return true; }
                    return false;
                }
            }
            if (st.done) return false;
            const seen = behind(it, list, it._index);
            if (!(anyScript || seen.miss || CJK.test(seen.text))) return false;
            const calm = now - st.heldAt > CALM_MS;
            // Не чаще AGAIN_MS и у части, что ещё не держала реплику: запрос упал, пока окно занято, а команда повторяется
            // каждый кадр (два интерпретатора ждут окно) — без предела вопрос уходил бы каждый кадр. Первый — сразу (askedAt 0).
            // После раннего (soon) — сразу: он перевода не ждал. Часть, что уже держала реплику, спрашиваем в фоне
            if (!st.busy && (st.soon || now - st.askedAt > AGAIN_MS)) ask(part, st, calm ? 'run' : '');
            // Окно ещё занято прошлой репликой — спросили заранее, а ждёт пока сама игра (команда повторится, пока окно не
            // освободится): срок и надпись — с того кадра, когда ждём уже мы
            const busy = typeof $gameMessage !== 'undefined' && $gameMessage && typeof $gameMessage.isBusy === 'function' && $gameMessage.isBusy();
            if (!st.busy || !calm || busy) return false;
            st.heldAt = now;
            waits.set(it, { list, index: it._index, until: now + WAIT_MS });
            held(now);
            return true;
        };
        // Есть ли в списке реплика, что ждёт перевода, — как у hold (behind: и строка из таблицы плагина). it — интерпретатор этого
        // списка (номера события у KNS_CsvReader); без него строку из листа KNS не прочесть — считаем, что ждёт
        const texty = new WeakMap();
        const hasText = (list, it = {}) => {
            if (!texty.has(list)) texty.set(list, list.some((c, i) => {
                if (!c || !(c.code in SHOW)) return false;
                const seen = behind(it, list, i);
                return anyScript || seen.miss || CJK.test(seen.text);
            }));
            return texty.get(list);
        };
        // Ранний запрос части (soon): не чаще раза в CALM_MS на часть — параллельное событие начинается заново каждые несколько кадров
        const soon = (part, list, it) => {
            const st = stateOf(part);
            const now = Date.now();
            if (st.done || st.busy || now - st.soonAt <= CALM_MS || now - st.askedAt <= AGAIN_MS || !hasText(list, it)) return false;
            st.soonAt = now;
            ask(part, st, 'soon');
            return true;
        };
        // Интерпретатор начал список из данных игры (те же части, что у hold). Событие карты — игрок уже в нём: запрос сразу, как с
        // реплики (run); параллельное (триггер 4) и общее событие — ранним запросом, его реплики ещё могут и не наступить. Общие
        // события из 117 этого списка (один уровень) — ранним запросом
        const early = (it, list) => {
            if (!Array.isArray(list)) return;
            index();
            const part = partOf.get(list) || templateCopy(it, list);
            if (!part) return;
            const st = stateOf(part);
            const now = Date.now();
            const page = part.ev ? part.ev.pages.find((pg) => pg && pg.list === list) : null;
            if (part.ev && !(page && page.trigger === 4)) {
                if (!st.done && !st.busy && now - st.askedAt > AGAIN_MS && hasText(list, it)) ask(part, st, 'run');
            } else soon(part, list, it);
            // Первые SOON_MAX вызванных общих событий с репликами — те же при каждом начале события
            const seen = new Set();
            for (const c of list) {
                if (seen.size >= SOON_MAX) break;
                const ce = c && c.code === 117 && Array.isArray(c.parameters) && typeof $dataCommonEvents !== 'undefined' && Array.isArray($dataCommonEvents) ? $dataCommonEvents[c.parameters[0]] : null;
                const cp = ce && Array.isArray(ce.list) ? partOf.get(ce.list) : null;
                if (!cp || seen.has(cp) || !hasText(ce.list)) continue;
                seen.add(cp);
                soon(cp, ce.list);
            }
        };
        // Большая карта (__RPG.tlBig): при входе переведено только видимое сразу, реплики — по событию. События рядом с игроком
        // (триггер «действие» или «касание», в странице есть реплика) — ранним запросом, ближние первыми, не чаще раза в NEAR_MS
        let nearMap = '';
        let nearAt = 0;
        const near = () => {
            if (!big.size || typeof $gameMap === 'undefined' || typeof $gamePlayer === 'undefined' || !$gameMap || !$gamePlayer || typeof $gameMap.events !== 'function') return;
            const map = mapName($gameMap.mapId());
            const now = Date.now();
            if (!big.has(map) || (map === nearMap && now - nearAt < NEAR_MS)) return;
            nearMap = map;
            nearAt = now;
            index();
            const px = $gamePlayer.x;
            const py = $gamePlayer.y;
            const far = (e) => (typeof $gameMap.distance === 'function' ? $gameMap.distance(px, py, e.x, e.y) : Math.abs(e.x - px) + Math.abs(e.y - py));
            let n = 0;
            for (const e of $gameMap.events().filter((x) => x && far(x) <= NEAR).sort((a, b) => far(a) - far(b))) {
                if (n >= SOON_MAX) break;
                const pg = typeof e.page === 'function' ? e.page() : null;
                if (!pg || !Array.isArray(pg.list) || [3, 4].includes(pg.trigger)) continue;
                const part = partOf.get(pg.list) || (e._templateId > 0 && e._templateEvent && template() ? templateCopy({ _depth: 0, _eventId: e.eventId(), _mapId: $gameMap.mapId() }, pg.list) : null);
                if (part && soon(part, pg.list)) n++;
            }
        };
        // Ставим и после плагинов (они подменяют executeCommand и setup своими), и снова — если плагин заменил их позже. setup —
        // снаружи плагина: копию видно только после его setup
        const install = () => {
            if (typeof Game_Interpreter === 'undefined') return;
            const proto = Game_Interpreter.prototype;
            const orig = proto.executeCommand;
            if (typeof orig === 'function' && !orig.__rpgTlPart) {
                proto.executeCommand = function () {
                    try { if (hold(this)) return false; } catch (e) { /* реплика — как есть */ }
                    return orig.apply(this, arguments);
                };
                proto.executeCommand.__rpgTlPart = true;
            }
            const setup = proto.setup;
            if (typeof setup === 'function' && !setup.__rpgTlCopy) {
                proto.setup = function (list) {
                    const out = setup.apply(this, arguments);
                    try {
                        if (Array.isArray(list) && Array.isArray(this._list) && this._list !== list) copies.set(this, { src: list, copy: this._list, got: null });
                        else copies.delete(this);
                    } catch (e) { /* без копии — как раньше */ }
                    try { early(this, list); } catch (e) { /* спросит реплика */ }
                    return out;
                };
                proto.setup.__rpgTlCopy = true;
            }
        };
        install();
        setInterval(() => { install(); try { near(); } catch (e) { /* спросит реплика */ } }, 1000);
    }

    // Экран не гаснет, пока игра на экране: иначе телефон блокируется посреди сцены или
    // длинного диалога, если долго его не касаться. Скрыли вкладку — браузер снимает
    // блокировку сам, вернулись — ставим снова. Safari может дать её только после касания
    // страницы, поэтому просим и по касанию. Но если 10 минут никто ничего не нажимал —
    // отошли или уснули с открытой игрой, — экрану можно погаснуть: иначе он горел бы
    // часами. Первое же касание снова не даёт ему гаснуть. Авто-текст идёт по реплике — это тоже игра, не простой.
    // Без HTTPS (сервер по http://) navigator.wakeLock у браузера нет. Тогда на телефоне — как NoSleep.js: крошечный ролик в
    // странице, начатый касанием. Экран браузер держит только ради ролика, который «звучит»: ради ролика без звука (muted) его
    // не держат ни Safari, ни Chrome, а Safari — и ради ролика с loop. Поэтому звук у нашего включён — в нём тишина, — а по
    // кругу он идёт перемоткой к началу. Чтобы ролик со звуком не менял, как звучит игра (на iPhone с выключенным звонком
    // игра зазвучала бы, а музыка других приложений встала), звук страницы на это время — «фоновый» (audioSession).
    // Пока играет ролик или звук самой игры, наш стоит: iPhone играет один ролик со звуком за раз, и встал бы ролик игры.
    // На компьютере ролика нет: там экран так быстро не гаснет. Не вышло и так — в меню ⚙ под «Ещё» строка «Экран может
    // гаснуть»: касание объясняет, что делать
    function setupWakeLock() {
        const native = !!(navigator.wakeLock && navigator.wakeLock.request);
        if (!native && !TOUCH_FIRST) return;
        const IDLE_MS = 10 * 60 * 1000;
        let lock = null, asking = false, lastInput = Date.now();
        // Последнее действие игрока: касания и клавиши — здесь, геймпад — по отметке движка
        const idle = () => !(gameSettings.get('auto') && talking()) && Date.now() - Math.max(lastInput,
            (typeof Input !== 'undefined' && Input.date) || 0,
            (typeof TouchInput !== 'undefined' && TouchInput.date) || 0) > IDLE_MS;
        // Секунда чёрного 16×16 с тишиной; MP4 (H.264 + AAC) играют все телефоны
        const WAKE_MP4 = 'data:video/mp4;base64,AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAWUbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAA+gAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAwAAAmp0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAA+gAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAABAAAAAQAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAPoAAAAAAABAAAAAAHibWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAABAAAAAQABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABjW1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAU1zdGJsAAAAuXN0c2QAAAAAAAAAAQAAAKlhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAABAAEABIAAAASAAAAAAAAAABDExhdmMgbGlieDI2NAAAAAAAAAAAAAAAAAAAAAAAAAAAGP//AAAAL2F2Y0MBQsAe/+EAFmdCwB7ZHsBEAAADAAQAAAMAIDxYuSABAAZoy4BlLIAAAAAQcGFzcAAAAAEAAAABAAAAFGJ0cnQAAAAAAAABYAAAAWAAAAAYc3R0cwAAAAAAAAABAAAABAAAEAAAAAAUc3RzcwAAAAAAAAABAAAAAQAAABxzdHNjAAAAAAAAAAEAAAABAAAAAQAAAAEAAAAkc3RzegAAAAAAAAAAAAAABAAAAA8AAAAKAAAACgAAAAkAAAAgc3RjbwAAAAAAAAAEAAAF2QAABfAAAAYCAAAGFAAAAnl0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAACAAAAAAAAA+gAAAAAAAAAAAAAAAEBAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAPoAAAEAAABAAAAAAHxbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAAAfQAAAI0BVxAAAAAAALWhkbHIAAAAAAAAAAHNvdW4AAAAAAAAAAAAAAABTb3VuZEhhbmRsZXIAAAABnG1pbmYAAAAQc21oZAAAAAAAAAAAAAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAABYHN0YmwAAAB+c3RzZAAAAAAAAAABAAAAbm1wNGEAAAAAAAAAAQAAAAAAAAAAAAIAEAAAAAAfQAAAAAAANmVzZHMAAAAAA4CAgCUAAgAEgICAF0AVAAAAAAAfQAAAAXcFgICABRWIVuUABoCAgAECAAAAFGJ0cnQAAAAAAAAfQAAAAXcAAAAgc3R0cwAAAAAAAAACAAAACAAABAAAAAABAAADQAAAAChzdHNjAAAAAAAAAAIAAAABAAAAAQAAAAEAAAACAAAAAgAAAAEAAAA4c3RzegAAAAAAAAAAAAAACQAAABUAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAACRzdGNvAAAAAAAAAAUAAAXEAAAF6AAABfoAAAYMAAAGHQAAABpzZ3BkAQAAAHJvbGwAAAACAAAAAf//AAAAHHNiZ3AAAAAAcm9sbAAAAAEAAAAJAAAAAQAAAD11ZHRhAAAANW1ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAG1kaXJhcHBsAAAAAAAAAAAAAAAACGlsc3QAAAAIZnJlZQAAAGltZGF03gIATGF2YzU5LjM3LjEwMAACMEAOAAAAC2WIhAS8mKAAIL+AARggBwEYIAcAAAAGQZo4CXqAARggBwEYIAcAAAAGQZpUAj6gARggBwEYIAcAAAAFQZpgEPUBGCAHARggBw==';
        let video = null, session = null, failed = false;
        const others = () => [...document.querySelectorAll('video, audio')].some((m) => m !== video && !m.paused && !m.ended);
        const stopVideo = () => {
            if (video && !video.paused) video.pause();
            if (session !== null) { try { navigator.audioSession.type = session; } catch (e) { /* как было */ } session = null; }
        };
        const cant = () => {
            if (failed) return;
            failed = true;
            stopVideo();
            addMenuItem({ id: '_sys_awake', icon: 'awake', label: T.awake_off, onClick: () => { closeMenu(); gameNote(T.awake_why); } });
        };
        // gesture — из касания или клавиши: только тогда отказ браузера значит «не может»; иначе — дождёмся касания
        const startVideo = (gesture) => {
            if (failed) return;
            if (!video) {
                video = document.createElement('video');
                video.id = '_wake_video';
                video.setAttribute('playsinline', '');
                video.preload = 'auto';
                video.src = WAKE_MP4;
                // В странице, но вне экрана: iPhone держит экран только ради ролика в документе
                video.style.cssText = 'position:fixed; left:-64px; top:-64px; width:16px; height:16px; opacity:0; pointer-events:none;';
                video.addEventListener('timeupdate', () => { if (video.currentTime > 0.5) video.currentTime = 0; });
                video.addEventListener('error', cant);
                document.body.appendChild(video);
            }
            if (!video.paused || others()) return;
            if (navigator.audioSession && session === null) {
                try { session = navigator.audioSession.type; navigator.audioSession.type = 'ambient'; } catch (e) { session = null; }
            }
            let p = null;
            try { p = _originalVideoPlay.call(video); } catch (e) { p = Promise.reject(e); }
            if (p && p.catch) p.catch((e) => { if (e && e.name === 'AbortError') return; stopVideo(); if (gesture) cant(); });
        };
        // Сразу при запуске тоже пробуем: игре в рамке библиотеки браузер может разрешить звук и без касания (allow="autoplay")
        const acquire = (gesture = false) => {
            if (document.visibilityState !== 'visible' || idle()) return;
            if (!native) { if (document.body) startVideo(gesture); return; }
            if (lock || asking) return;
            asking = true;
            navigator.wakeLock.request('screen').then((l) => {
                lock = l;
                l.addEventListener('release', () => { if (lock === l) lock = null; });
            }).catch(() => {}).finally(() => { asking = false; });
        };
        const onInput = (e) => { lastInput = Date.now(); acquire(!!(e && e.isTrusted && e.type !== 'visibilitychange')); };
        acquire();
        document.addEventListener('visibilitychange', onInput);
        ['touchend', 'click', 'keydown'].forEach(t => window.addEventListener(t, onInput, { capture: true, passive: true }));
        if (!native) {
            // Заиграл ролик или звук игры — наш стоит; кончился — снова наш
            document.addEventListener('play', (e) => { if (e.target !== video) stopVideo(); }, true);
            for (const t of ['pause', 'ended']) document.addEventListener(t, (e) => { if (e.target !== video) setTimeout(acquire, 300); }, true);
            document.addEventListener('visibilitychange', () => { if (document.hidden) stopVideo(); });
        }
        setInterval(() => {
            if (idle()) {
                if (lock) { const l = lock; lock = null; l.release().catch(() => {}); }
                stopVideo();
            } else acquire();   // геймпад будит только отметкой движка — проверяем и её
        }, 30000);
    }

    // Пока игра грузится, экран чёрный — иногда секунды, а с большим шрифтом на медленной
    // сети и дольше: непонятно, грузится она или зависла. Через полсекунды внизу появляется
    // «Загрузка игры…» и держится, пока не начнётся первая сцена после загрузочной.
    // Внизу, а не по центру: в центре движок рисует свою картинку загрузки
    function setupLoadingHint() {
        const style = document.createElement('style');
        style.textContent = `
            #_loading_hint { position: fixed; left: 50%; bottom: calc(max(20px, env(safe-area-inset-bottom)) + 12px); transform: translateX(-50%); z-index: 2147483645; padding: 7px 14px 7px 12px; white-space: nowrap; pointer-events: none; opacity: 0; transition: opacity .3s; }
            #_loading_hint._show { opacity: 1; }
            /* Телефон стоя: внизу пульт, и плашка ложилась на джойстик и X — встаёт над ним (единица --u — та же, что у #_mob_ctrl) */
            @media (pointer: coarse) and (orientation: portrait) { #_loading_hint { bottom: calc(clamp(38px, 10.5vmin, 58px) * 2.85 + 100px + env(safe-area-inset-bottom)); } }
        `;
        document.head.appendChild(style);
        const hint = document.createElement('div');
        hint.id = '_loading_hint';
        // Общая плашка и три золотых пикселя (setupUiLook), как «Перевожу…»
        hint.className = '_mk_plate _mk_dots';
        hint.textContent = T.loading;
        document.body.appendChild(hint);

        // Страница без движка RPG Maker (своя сборка на HTML): сцен не будет, и надпись висела бы все две минуты. У настоящей
        // игры движок может подгружаться и после load (MZ сам подключает скрипты), но main.js или rpg_core есть в странице всегда
        const noEngine = () => document.readyState === 'complete' && typeof SceneManager === 'undefined'
            && !document.querySelector('script[src*="main.js"], script[src*="rpg_core"], script[src*="rmmz_"]');
        const done = () => {
            if (noEngine()) return true;
            // Игра упала — показывает свой экран ошибки, наша надпись там лишняя
            if (typeof Graphics !== 'undefined' && Graphics._errorPrinter && Graphics._errorPrinter.innerHTML.trim()) return true;
            if (typeof SceneManager === 'undefined' || !SceneManager._scene) return false;
            if (SceneManager._stopped) return true;
            const scene = SceneManager._scene;
            if (typeof Scene_Boot !== 'undefined' && scene instanceof Scene_Boot) return false;
            return scene.isStarted ? scene.isStarted() : !!SceneManager._sceneStarted;
        };
        // Сколько уже пришло. Размер всей игры заранее неизвестен, поэтому «из N» нет. Нет данных (чужой адрес без
        // Timing-Allow-Origin, старый браузер) — надпись остаётся без числа
        let bytes = 0, lastBytesAt = Date.now(), lastFile = '', shown = 0;
        const pending = new Map();   // идущие сейчас запросы: какой файл не пришёл
        const shortFile = (u) => {
            try { return decodeURIComponent(new URL(String(u), location.href).pathname).slice(0, 200); } catch (_) { return String(u || '').replace(/[?#].*$/, '').slice(0, 200); }
        };
        try {
            new PerformanceObserver((list) => {
                for (const e of list.getEntries()) {
                    const n = e.transferSize || e.encodedBodySize || e.decodedBodySize || 0;
                    if (n > 0) { bytes += n; lastBytesAt = Date.now(); }
                    lastFile = e.name;
                }
            }).observe({ type: 'resource', buffered: true });
        } catch (_) { /* без наблюдателя — без числа и без сторожа */ bytes = -1; }
        let seq = 0;
        const track = (url) => { const id = ++seq; pending.set(id, url); return () => pending.delete(id); };
        // Обёртки — поверх уже стоящих (блок лишних запросов выше): зовём прежние как есть
        const xOpen = XMLHttpRequest.prototype.open;
        XMLHttpRequest.prototype.open = function(method, url) {
            try {
                // Повторный open() того же XHR до loadend: старый запрос уже не идёт, его запись иначе висела бы вечно
                if (this.__rpgEnd) this.__rpgEnd();
                const end = this.__rpgEnd = track(url); this.addEventListener('loadend', end, { once: true });
                // Большой файл на медленной сети в запись ресурсов попадает только докачанным: пока он идёт, жизнь — в progress
                this.addEventListener('progress', () => { lastBytesAt = Date.now(); });
            } catch (_) {}
            return xOpen.apply(this, arguments);
        };
        const f0 = window.fetch;
        if (f0) {
            window.fetch = function(input) {
                let end = null;
                try { end = track(typeof input === 'string' ? input : (input && input.url) || ''); } catch (_) {}
                const p = f0.apply(this, arguments);
                if (end) p.then(end, end);
                return p;
            };
        }

        const show = setTimeout(() => hint.classList.add('_show'), 500);
        let stuck = false, tickAt = Date.now();
        const t0 = Date.now();
        const hide = () => {
            clearInterval(watch); clearInterval(guard); clearTimeout(show); hint.classList.remove('_show'); setTimeout(() => hint.remove(), 400);
            // Игра всё-таки дошла до первой сцены: экран «не догружается» у родителя снимаем
            if (stuck) { stuck = false; try { window.parent.postMessage({ type: 'rpg:unstuck' }, '*'); } catch (_) {} }
        };
        const watch = setInterval(() => { if (done()) hide(); }, 200);
        // Раз в секунду: число на надписи и сторож. Опоздавший таймер — главный поток занят (разбор шрифта, большого файла),
        // это не зависание: отсчёт «без новых байт» начинаем заново
        const guard = setInterval(() => {
            const now = Date.now();
            const late = now - tickAt - 1000 > 400;
            tickAt = now;
            if (bytes >= 1048576) {
                const mb = Math.round(bytes / 1048576);
                if (mb !== shown) { shown = mb; hint.textContent = T.loading_size(mb); }
            }
            // «Скрыть» (H): кадр стоит, и игра ничего не просит — не зависла, а экран остановки лёг бы поверх тёмного
            if (late || document.hidden || (window.__rpgPanic && window.__rpgPanic.isOn())) { lastBytesAt = now; return; }
            if (stuck || bytes < 0 || window.parent === window || (window.__RPG && window.__RPG.selftest) || now - lastBytesAt < 20000) return;
            // Заставка плагина и ролик ждут своё время (до 30 с, как при «Продолжить на телефоне»): новых байт тогда нет по делу
            let sceneName = '';
            try { sceneName = SceneManager._scene.constructor.name || ''; } catch (_) {}
            if (/splash/i.test(sceneName) && now - t0 < 30000) return;
            if ([...document.querySelectorAll('video')].some((v) => !v.paused && !v.ended)) return;
            stuck = true;
            const file = shortFile(pending.size ? pending.values().next().value : lastFile).replace(/^\/g\/(?:u[0-9a-f]{16})?[0-9a-f]{32}\//, '/');
            try { window.parent.postMessage({ type: 'rpg:stuck', file, bytes: Math.max(0, bytes) }, '*'); } catch (_) {}
            if (typeof window.__rpgReport === 'function') window.__rpgReport('hang', `Игра не догружается: ${Math.round(bytes / 1048576)} МБ за ${Math.round((now - t0) / 1000)} с`, file, 0, '');
        }, 1000);
        // Молчаливо прячем через две минуты — но не после «не догружается»: там надпись и экран родителя говорят сами
        setTimeout(() => { if (!stuck) hide(); }, 120000);
    }

    // Мышь на компьютере: не двигалась 2,5 с — стрелка и кружок ⚙ уходят, чтобы не мешать картинке. Касания не трогаем:
    // таймер включается только от настоящей мыши. Открыто меню ⚙ или наша панель — ничего не прячем
    function setupMouseIdle() {
        const style = document.createElement('style');
        style.textContent = `
            html._mouse_idle, html._mouse_idle * { cursor: none !important; }
            html._mouse_idle #_sys_menu_container #_sys_btn:not(._open) { opacity: 0; }
        `;
        document.head.appendChild(style);
        const root = document.documentElement;
        const PANELS = '#_sys_panel._open, #_keys_panel._open, #_hints._open, #_rewind, #_whois, #_codehelp, #_shot';
        const busy = () => [...document.querySelectorAll(PANELS)].some((el) => el.getClientRects().length > 0);
        let timer = 0;
        const arm = () => {
            clearTimeout(timer);
            timer = setTimeout(() => { if (busy()) arm(); else root.classList.add('_mouse_idle'); }, 2500);
        };
        const wake = (e) => {
            if (e.pointerType && e.pointerType !== 'mouse') { clearTimeout(timer); root.classList.remove('_mouse_idle'); return; }
            root.classList.remove('_mouse_idle');
            arm();
        };
        window.addEventListener('pointermove', wake, { capture: true, passive: true });
        window.addEventListener('pointerdown', wake, { capture: true, passive: true });
        window.addEventListener('wheel', wake, { capture: true, passive: true });
        // Игрок на клавиатуре или геймпаде дошёл Tab-ом до ⚙: кружок прозрачный, но фокус на нём — показать его
        window.addEventListener('focusin', (e) => { if (e.target && e.target.id === '_sys_btn') wake(e); }, true);
    }

    // --- 6. ДИАГНОСТИКА, ТАЧ-РЕЖИМ, МОНИТОРЫ ---
    // Счётчик кадров считает, только пока он на экране. Раньше он и журнал ниже
    // работали на каждом кадре всю игру, даже скрытые, — лишняя работа для телефона
    function setupFpsMonitor() {
        let visible = false;
        let raf = 0;

        const monitor = document.createElement('div');
        monitor.id = '_fps_monitor';
        // Место Л — левый верх области игры: под ⚙ теперь встаёт плашка после P, а справа может открыться панель
        monitor.style.cssText = `display: none; position: fixed; top: max(12px, env(safe-area-inset-top)); left: calc(var(--rpg-cx, 50vw) - var(--rpg-aw, 100vw) / 2 + 12px); z-index: 2147483605; background: var(--mk-plate); color: var(--mk-text); font: 12px/1.5 var(--mk-font); font-variant-numeric: tabular-nums; padding: ${TOUCH_FIRST ? '4px 8px' : '8px 10px; min-width: 130px'}; border-radius: var(--mk-radius-sm); pointer-events: none; border: 1px solid var(--mk-line-window);`;
        document.body.appendChild(monitor);

        const HISTORY = 60;
        let fpsHistory, frameTimes, lastFrame, frameCount, lastFpsUpdate, lagSpikes;
        function reset() {
            fpsHistory = new Array(HISTORY).fill(60);
            frameTimes = []; lastFrame = performance.now(); frameCount = 0; lastFpsUpdate = performance.now(); lagSpikes = 0;
        }

        function sparkline(data) {
            const bars = ['▁','▂','▃','▄','▅','▆','▇','█'];
            const min = Math.min(...data), max = Math.max(...data) || 1;
            return data.slice(-20).map(v => bars[Math.max(0, Math.min(Math.round(((v - min) / (max - min)) * (bars.length - 1)), bars.length - 1))]).join('');
        }

        function getColor(fps) { return fps >= 55 ? 'var(--mk-ok)' : fps >= 40 ? '#d6a848' : fps >= 25 ? '#d68a48' : 'var(--mk-danger)'; }

        function tick() {
            const now = performance.now(), frameTime = now - lastFrame;
            lastFrame = now;
            frameCount++; frameTimes.push(frameTime);

            if (frameTimes.length > HISTORY) frameTimes.shift();
            if (frameTime > 50) lagSpikes++;

            if (now - lastFpsUpdate >= 500) {
                const currentFps = Math.round(frameCount / ((now - lastFpsUpdate) / 1000));
                frameCount = 0; lastFpsUpdate = now;

                fpsHistory.push(currentFps);
                if (fpsHistory.length > HISTORY) fpsHistory.shift();

                const avgFps = Math.round(fpsHistory.reduce((a, b) => a + b, 0) / fpsHistory.length);
                const avgFrameTime = frameTimes.reduce((a, b) => a + b, 0) / frameTimes.length;
                const color = getColor(currentFps);
                // На телефоне — одной строкой: карточка с графиком закрывала угол картинки и край кнопки «Рядом»
                monitor.innerHTML = TOUCH_FIRST ? `<span style="color:${color}">${T.fps_line(currentFps, lagSpikes)}</span>` : `
                    <span style="color:${color};font-size:16px;font-weight:bold">${currentFps} FPS</span><br>
                    <span style="color:rgba(232,223,200,0.7)">${T.fps_frame}: ${avgFrameTime.toFixed(1)}ms</span><br>
                    <span style="color:rgba(232,223,200,0.5)">min:${Math.min(...fpsHistory)} avg:${avgFps} max:${Math.max(...fpsHistory)}</span><br>
                    <span style="color:var(--mk-danger);font-size:12px">${T.fps_spikes}: ${lagSpikes}</span><br>
                    <span style="color:${color};letter-spacing:0;font-size:10px">${sparkline(fpsHistory)}</span>
                `;
            }
            if (visible) raf = requestAnimationFrame(tick);
        }

        function setVisible(v) {
            visible = v;
            monitor.style.display = v ? 'block' : 'none';
            cancelAnimationFrame(raf);
            raf = 0;
            if (v) { reset(); raf = requestAnimationFrame(tick); }
        }
        window.__toggleFpsMonitor = () => setVisible(!visible);

        addMenuItem({ id: '_sys_fps', icon: 'fps', label: T.fps, isOn: () => visible, onClick: () => setVisible(!visible) });
        if (location.search.includes('fps') || location.search.includes('dev')) setVisible(true);
    }

    // Журнал подтормаживаний пишет, пока открыт
    function setupSpikeDiagnostics() {
        const SPIKE_THRESHOLD_MS = 40;
        const MAX_LOG = 30;
        const log = [];
        let lastFrameTime = performance.now();
        const sessionStart = performance.now();
        let recording = false;
        let raf = 0;
        window.__spikeLog = log;

        const panel = document.createElement('div');
        // id нужен перехватчику касаний на телефоне: без него он глотал нажатия
        // по этой панели, и кнопка «Очистить» не работала
        panel.id = '_spike_panel';
        // Слой — как у счётчика кадров, ниже меню ⚙: журнал накрывал пункт, которым его выключают. На телефоне — вверху под рядом ⚙:
        // внизу он ложился на реплику, выбор и весь пульт. Уже 480 px — лёжа справа «момент» и «перемотка»
        panel.style.cssText = `display: none; position: fixed; ${TOUCH_FIRST ? 'top: calc(max(12px, env(safe-area-inset-top)) + 56px); max-height: max(26vh, 150px); max-width: 480px' : 'bottom: 10px; max-height: 45vh'}; left: 10px; right: 10px; background: var(--mk-plate); border: 1px solid var(--mk-line-window); border-radius: var(--mk-radius-lg); z-index: 2147483605; font: 12px/1.45 var(--mk-font); font-variant-numeric: tabular-nums; color: #e8dfc8; overflow-y: auto; -webkit-overflow-scrolling: touch; pointer-events: auto;`;
        panel.innerHTML = `<div style="position:sticky;top:0;background:var(--mk-bg-card);padding:6px 10px;border-bottom:1px solid var(--mk-hair);display:flex;justify-content:space-between;align-items:center;"><span style="color:var(--mk-text);font-weight:600">${T.spikes}</span><span id="_spike_count" style="color:var(--mk-danger)">${T.spikes_total}: 0</span><button type="button" id="_spike_clear" style="min-height:${TOUCH_FIRST ? 44 : 28}px;background:var(--mk-gold-fill);border:1px solid var(--mk-gold-line);border-radius:var(--mk-radius-sm);color:var(--mk-gold-light);padding:2px 10px;font:inherit;">${T.spikes_clear}</button><button type="button" id="_spike_close" class="_mk_x" aria-label="${T.close}">${icon('close')}</button></div><div id="_spike_log_body" style="padding:6px 10px;"></div>`;
        document.body.appendChild(panel);
        // Касания и прокрутка журнала — не игре: иначе на карте герой шёл бы туда, где нажали «Очистить»
        ['pointerdown', 'mousedown', 'mouseup', 'touchstart', 'touchmove', 'touchend', 'wheel', 'click'].forEach(t => {
            panel.addEventListener(t, (e) => e.stopPropagation(), { passive: true });
        });

        onTap(document.getElementById('_spike_clear'), () => {
            log.length = 0;
            document.getElementById('_spike_log_body').innerHTML = `<span style="color:rgba(232,223,200,0.5)">${T.spikes_cleared}</span>`;
            document.getElementById('_spike_count').textContent = `${T.spikes_total}: 0`;
        });

        shutLog = () => { if (!recording) return false; setOpen(false); renderMenu(); return true; };
        onTap(document.getElementById('_spike_close'), shutLog);

        function getGameState(frameMs) {
            const state = { ms: frameMs.toFixed(1), t: ((performance.now() - sessionStart) / 1000).toFixed(1) };
            try {
                const sm = window.SceneManager;
                if (!sm) return state;
                state.scene = sm._scene?.constructor?.name || '?';
                if (window.$gameMap) {
                    state.map = $gameMap._mapId || 0;
                    const events = $gameMap._events?.filter(Boolean) || [];
                    state.events = events.length;
                    state.parallelEvents = events.filter(e => e?._trigger === 4 && e?._interpreter?.isRunning?.()).length;
                    state.runningEvents = events.filter(e => e?._interpreter?.isRunning?.()).length;
                }
                if (window.$gameMessage) state.msg = $gameMessage.isBusy() ? 'ДА' : 'нет';
                if (window.$gameScreen) state.pics = ($gameScreen._pictures?.filter(Boolean) || []).length;
                if (window.PIXI?.utils?.TextureCache) state.textures = Object.keys(PIXI.utils.TextureCache).length;
                if (window.FilterController !== undefined) state.fc = FilterController.enabledAll ? 'ON' : 'off';
            } catch(e) {}
            return state;
        }

        function detectLoop() {
            const now = performance.now();
            const delta = now - lastFrameTime;
            lastFrameTime = now;

            if (delta > SPIKE_THRESHOLD_MS) {
                log.unshift(getGameState(delta));
                if (log.length > MAX_LOG) log.pop();
                const body = document.getElementById('_spike_log_body');
                if (body) body.innerHTML = log.map((s, i) => {
                    // Значок предупреждения — общий icon(), цвета — токены окон игры; «внимание» — --mk-warn, как --warn в библиотеке
                    const warn = (text) => `<span style="color:var(--mk-danger)"> <span style="fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;vertical-align:-2px">${icon('warn').replace('<svg ', '<svg width="13" height="13" ')}</span> ${text}</span>`;
                    const ms = s.ms > 80 ? 'var(--mk-danger)' : s.ms > 60 ? 'var(--mk-warn)' : 'var(--mk-text)';
                    return `<div style="border-bottom:1px solid var(--mk-hair);padding:3px 0"><span style="color:var(--mk-text-dim)">#${i+1} +${s.t}s</span><span style="color:${ms};font-weight:600"> ${s.ms} ${T.spikes_ms}</span><span style="color:var(--mk-text-dim)"> ${s.scene || '?'}</span>${s.parallelEvents > 0 ? warn(`${T.spikes_parallel}: ${s.parallelEvents}`) : ''}${s.textures > 200 ? warn(`${T.spikes_tex}: ${s.textures}`) : (s.textures ? `<span style="color:var(--mk-text-dim)"> ${T.spikes_tex}: ${s.textures}</span>` : '')}</div>`;
                }).join('');
                const countEl = document.getElementById('_spike_count');
                if (countEl) countEl.textContent = `${T.spikes_total}: ${log.length}`;
                stackCol();   // журнал вырос
            }
            if (recording) raf = requestAnimationFrame(detectLoop);
        }

        function setOpen(open) {
            recording = open;
            panel.style.display = open ? 'block' : 'none';
            stackCol();
            cancelAnimationFrame(raf);
            raf = 0;
            if (open) { lastFrameTime = performance.now(); raf = requestAnimationFrame(detectLoop); }
        }

        addMenuItem({ id: '_sys_spikes', icon: 'pulse', label: T.spikes, isOn: () => recording, onClick: () => setOpen(!recording) });
        if (location.search.includes('dev')) setOpen(true);
    }

    // Нажатие мимо открытого меню ⚙ закрывает его — и только: до игры не доходит ни оно, ни его хвост (mouseup, click, у касаний —
    // запоздалые события мыши). Раньше мышью, а на телефоне с «Касаниями по игре» и пальцем, тем же нажатием листалась реплика,
    // переставлялся выбор или уходил герой. Нажатие по другому нашему окну или кнопке (их id — с «_») и по полю игры идёт им;
    // невидимая зона джойстика — экран игры, а не кнопка. Правая кнопка мыши — игре, как раньше.
    // Слушает после жестов двух пальцев (те должны видеть касание и мимо меню) и раньше перехватчика касаний
    function setupMenuAway() {
        const ids = new Set();   // пальцы (или мышь), чьё нажатие закрыло меню. По номерам: палец на джойстике отпускание получит
        let until = 0;           // до какого времени глотаем касания и мышь без номера: 0 — отдаём, Infinity — палец ещё на экране
        const ours = (t) => !!(t && t.closest && ((t.closest('[id^="_"]') && !t.closest('#_stick_zone')) || isGameControl(t)));
        const away = (e) => {
            if (window.__rpgReplay) return;
            if (e.type === 'pointerdown') {
                // Новое нажатие — заново; второй палец того же касания — ещё не новое
                if (e.isPrimary || !ids.size) { ids.clear(); until = 0; }
                const open = !!document.getElementById('_sys_panel')?.classList.contains('_open');
                // Меню закрыло это самое касание — оно не второе: по «скрыть» прячет сразу (freeAt)
                if (open && !(e.target && e.target.closest && e.target.closest('#_sys_menu_container'))) { closeMenu(); freeAt = -Infinity; }
                // Только что ответили касанием (setupAnswers) — второе касание второпях не игре: выбрало бы ответ следующего вопроса
                const answered = performance.now() < window.__rpgAnswered;
                if ((open || ids.size || answered) && !(e.button > 0) && !ours(e.target)) { ids.add(e.pointerId); until = Infinity; }
            }
            if (/^pointer/.test(e.type) ? !ids.has(e.pointerId) : performance.now() >= until || ours(e.target)) return;
            e.stopImmediatePropagation();
            if (/^pointer(up|cancel)$/.test(e.type)) { ids.delete(e.pointerId); if (!ids.size) until = performance.now() + 400; }
        };
        for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'touchstart', 'touchmove', 'touchend', 'touchcancel', 'mousedown', 'mousemove', 'mouseup', 'click']) {
            window.addEventListener(type, away, { capture: true, passive: true });
        }
    }

    function setupTouchModeToggle() {
        if (!TOUCH_FIRST) return;

        window.__rpgTouchEnabled = !!gameSettings.get('touch');

        // Касание «по выбору, меню, списку сейвов» при выключенных «Касаниях по игре»: глотать всё нельзя — на телефоне
        // тогда не выбрать ответ и не нажать строку. Пропускаем в движок только касание внутри открытого активного списка
        // (Window_Selectable) или видимой кнопки MZ (Sprite_Button): его родной processTouch выберет и нажмёт сам. Меню
        // плагинов не на Window_Selectable такими не считаются — получают то же, что раньше. Любая ошибка — «не наше», глотаем
        const touchXY = (e) => {
            const t = (e.changedTouches && e.changedTouches[0]) || (e.touches && e.touches[0]) || e;
            return typeof t.clientX === 'number' ? [t.clientX, t.clientY] : null;
        };
        const shown = (o) => { for (let n = o; n; n = n.parent) if (n.visible === false) return false; return true; };
        const hitsNative = (e) => {
            try {
                const xy = touchXY(e);
                const scene = typeof SceneManager !== 'undefined' && SceneManager._scene;
                if (!xy || !scene || typeof Graphics === 'undefined' || !Graphics.pageToCanvasX) return false;
                const cx = Graphics.pageToCanvasX(xy[0] + (window.pageXOffset || 0)), cy = Graphics.pageToCanvasY(xy[1] + (window.pageYOffset || 0));
                // Место — суммой x и y по цепочке родителей, а не worldTransform: тот обновляется при отрисовке и сразу после
                // открытия окна или на медленном кадре ещё прежний
                const inside = (o, w, h) => {
                    let x = cx, y = cy;
                    for (let n = o; n; n = n.parent) { x -= n.x || 0; y -= n.y || 0; }
                    return x >= 0 && y >= 0 && x < w && y < h;
                };
                const layer = scene._windowLayer;
                if (layer && typeof Window_Selectable !== 'undefined') {
                    for (const w of layer.children) {
                        if (!(w instanceof Window_Selectable && w.active && shown(w) && (!w.isOpen || w.isOpen()))) continue;
                        // Ответы картинками (kz_PictureChoices): у окна размер нулевой, а где строка, знает его hitTest
                        if (inside(w, w.width, w.height) || (w.canvasToLocalX && w.hitTest(w.canvasToLocalX(cx), w.canvasToLocalY(cy)) >= 0)) return true;
                    }
                }
                if (typeof Sprite_Button !== 'undefined') {
                    const walk = (node, depth) => {
                        for (const c of (node && node.children) || []) {
                            if (c instanceof Sprite_Button) {
                                if (shown(c) && c.alpha > 0 && inside(c, c.width, c.height)) return true;
                            } else if (depth < 3 && walk(c, depth + 1)) return true;
                        }
                        return false;
                    };
                    if (walk(scene, 0)) return true;
                }
            } catch (err) { /* движок ещё не готов или своя сцена — по-старому */ }
            return false;
        };
        window.__rpgTouchToUi = hitsNative;
        // Касание, начатое внутри такого места, пропускаем до конца (движок ждёт и движение, и отпускание — иначе он остался
        // бы «с нажатым пальцем»). Событий отпускания несколько (pointerup, touchend, mouseup) — пропуск гаснет с задержкой
        // Отдать движку событие, что держали (makeNativeTouch). Касание — прямо в обработчик движка (TouchInput._onTouchStart и
        // т.д.) простым объектом с теми же точками: new Touch() в Safari на iPhone нет, собранное заново событие там не вышло бы,
        // и касание по меню пропало бы. Обработчики MV и MZ читают только changedTouches/touches и preventDefault. Мышь и
        // указатель — новым событием тех же полей на ту же цель (эти конструкторы есть везде). Флаг __rpgReplay — для наших
        // слушателей на window, они это событие уже видели (setupTwoFingers)
        const TOUCH_FN = { touchstart: '_onTouchStart', touchmove: '_onTouchMove', touchend: '_onTouchEnd', touchcancel: '_onTouchCancel' };
        // Большой палец на джойстике или кнопке — не второй палец игры: по двум точкам движок делает «отмену» вместо выбора и шага
        const gameTouches = (e) => Array.from(e.touches || []).filter((t) => Array.from(e.changedTouches || []).some((c) => c.identifier === t.identifier)
            || !(t.target && t.target.closest && t.target.closest(OUR_UI)));
        const replay = (e) => {
            // «Играть вместе», чужой ход: сюда касание хозяина приходит мимо guardHost (together-host)
            if (window.__rpgTogether && window.__rpgTogether.mayPress && !window.__rpgTogether.mayPress()) return;
            try {
                window.__rpgReplay = true;
                if (/^touch/.test(e.type)) {
                    const fn = typeof TouchInput !== 'undefined' && TouchInput[TOUCH_FN[e.type]];
                    if (typeof fn !== 'function') return;
                    const copy = (list) => Array.from(list || [], (t) => ({ identifier: t.identifier, target: t.target, clientX: t.clientX, clientY: t.clientY,
                        pageX: t.pageX, pageY: t.pageY, screenX: t.screenX, screenY: t.screenY }));
                    fn.call(TouchInput, { type: e.type, target: e.target, timeStamp: e.timeStamp, cancelable: false, defaultPrevented: true,
                        touches: copy(gameTouches(e)), targetTouches: copy(e.targetTouches), changedTouches: copy(e.changedTouches),
                        preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {} });
                } else (e.target || document).dispatchEvent(/^pointer/.test(e.type) ? new PointerEvent(e.type, e) : new MouseEvent(e.type, e));
            } catch (err) { /* упал обработчик движка или плагина — как и с настоящим касанием, игре это не мешает */ }
            finally { window.__rpgReplay = false; }
        };
        // Короткое касание, что взяла невидимая зона джойстика (releaseStick): под ней список или кнопка движка — касание им
        window.__rpgTapGame = (e) => {
            if (!hitsNative(e)) return;
            const t = [{ identifier: 1, target: e.target, clientX: e.clientX, clientY: e.clientY, pageX: e.pageX, pageY: e.pageY, screenX: e.screenX, screenY: e.screenY }];
            for (const [type, touches] of [['touchstart', t], ['touchend', []]]) replay({ type, target: e.target, timeStamp: e.timeStamp, touches, targetTouches: touches, changedTouches: t });
        };
        const nativeTouch = makeNativeTouch(hitsNative, replay, (since) => !!window.__rpgMulti || (window.__rpgMultiAt || 0) >= since,
            setTimeout, clearTimeout, () => performance.now());

        // Останавливает событие на window: слушатель на window, добавленный позже (открытой панелью), касаний по игре не получит
        const interceptor = (e) => {
            if (window.__rpgReplay) return;
            if (window.__rpgTouchEnabled) {
                if (e.type === 'touchstart' && e.touches && e.touches.length > 1) Object.defineProperty(e, 'touches', { value: gameTouches(e) });
                return;
            }
            // Наше меню и кнопки — и поля с кнопками самой игры: касание по ним — им. Раньше
            // «Retry» на экране ошибки загрузки в MV не нажимался (он ждёт само касание,
            // а не «клик»), и выйти можно было только перезапуском
            if (e.target && e.target.closest && (e.target.closest(OUR_UI) || isGameControl(e.target))) return;
            if (nativeTouch(e)) return;
            e.stopPropagation();
            e.stopImmediatePropagation();
        };

        const TYPES = ['touchstart', 'touchmove', 'touchend', 'mousedown', 'mousemove', 'mouseup', 'pointerdown', 'pointermove', 'pointerup'];
        TYPES.forEach(ev => {
            window.addEventListener(ev, interceptor, { capture: true, passive: false });
        });
        // ...но дальше самого поля или кнопки касание не идёт: движок принял бы его за
        // касание картинки — на карте герой пошёл бы туда, а на iPhone поле не получило бы фокус
        const keepToControl = (e) => { if (!window.__rpgTouchEnabled && isGameControl(e.target)) e.stopPropagation(); };
        TYPES.forEach(ev => document.documentElement.addEventListener(ev, keepToControl, { passive: true }));

        window.__toggleRpgTouchMode = function() {
            window.__rpgTouchEnabled = !window.__rpgTouchEnabled;
            gameSettings.set('touch', window.__rpgTouchEnabled);
        };
        addMenuItem({ id: '_sys_touch', icon: 'tap', label: T.touch, isOn: () => window.__rpgTouchEnabled, onClick: () => window.__toggleRpgTouchMode() });
    }

    // Касание «по списку или кнопке движка» (setupTouchModeToggle) не уходит в движок сразу, а ждёт 150 мс — тот же порог, что у
    // второго пальца касания двумя пальцами (setupTwoFingers). Пришёл второй палец — это «скрыть» или щипок, и первый палец
    // не должен успеть выбрать или нажать строку (на выбранной MV и MZ делают «ОК»). Палец поднят или 150 мс прошло — движку
    // отдаётся всё, что накопилось, по порядку, дальше события идут как были. Держим только начало касания; пока ждём,
    // касание глотается. hits — «касание внутри списка/кнопки», replay — отдать событие движку, gestured(с) — не было ли
    // с момента с второго пальца
    function makeNativeTouch(hits, replay, gestured, setT, clearT, now) {
        const HOLD_MS = 150;
        const START = /^(touchstart|mousedown|pointerdown)$/, END = /^(touchend|touchcancel|mouseup|pointerup|pointercancel)$/;
        let passing = false, passTimer = 0, held = null, kind = '';
        // Пока касание держим, его браузерное продолжение (мышь и щелчок следом) гасим: движок сам делает то же в своих
        // обработчиках, а без этого он получил бы нажатие дважды
        const swallow = (e) => { if (e.cancelable && /^touch/.test(e.type)) e.preventDefault(); };
        const armPass = () => {
            clearT(passTimer);
            // Событий отпускания несколько (pointerup, touchend, mouseup) — пропуск гаснет с задержкой
            passTimer = setT(() => { passing = false; }, 300);
        };
        const release = () => {
            const h = held;
            held = null;
            clearT(h.timer);
            if (gestured(h.at)) return;
            passing = true;
            kind = h.list.some((x) => /^touch/.test(x.type)) ? 'touch' : 'mouse';
            for (const x of h.list) replay(x);
        };
        // Касание кончается своим touchend (или touchcancel), мышь — mouseup: после него пропуск гаснет сразу, и следующее
        // касание по списку снова держим. Иначе второй быстрый тап (300 мс таймера) шёл бы в движок без защиты от двух пальцев
        const last = (e) => (kind === 'touch' ? /^touch(end|cancel)$/ : /^mouseup$/).test(e.type);
        return (e) => {
            if (held) {
                held.list.push(e);
                swallow(e);
                if (END.test(e.type)) { release(); if (passing) { if (last(e)) passing = false; else armPass(); } }
                return false;
            }
            if (START.test(e.type)) {
                if (!hits(e)) return false;
                clearT(passTimer);
                if (passing) return true;
                held = { at: now(), list: [e], timer: setT(() => { if (held) release(); }, HOLD_MS) };
                swallow(e);
                return false;
            }
            if (passing && END.test(e.type)) {
                if (last(e)) { clearT(passTimer); passing = false; return true; }
                armPass();
            }
            return passing;
        };
    }

    // Что чит-меню запомнило на игру (rpgCheatsModes_<id>): включено ли что-то не «как в игре». Формат растёт — множители,
    // частота боёв, сила врагов, заморозки, — поэтому смотрим не на одно поле: любое включённое (true) или не по умолчанию
    // (enc ≠ 1, enemy ≠ 1, есть заморозки). Не разобралась запись — по старому: есть слово true
    function cheatsKept(raw) {
        if (!raw) return false;
        let m = null;
        try { m = JSON.parse(raw); } catch (e) { return String(raw).includes('true'); }
        if (!m || typeof m !== 'object') return false;
        if (Object.values(m).some((v) => v === true)) return true;
        if (m.enc !== undefined && m.enc !== null && m.enc !== 1) return true;
        if (m.enemy !== undefined && m.enemy !== null && m.enemy !== 1) return true;
        const f = m.frozen;
        return !!f && (Object.keys(f.v || {}).length > 0 || (f.gold !== undefined && f.gold !== null));
    }

    // Чит-меню (cheats.js — своё, панель поверх игры) — при первом нажатии пункта в меню ⚙: в каждую игру
    // заранее его не грузим, пользуются им не все
    function injectCheats() {
        let state = 'idle';   // idle → loading → ready
        let openOnLoad = false;
        let openWith;         // { query, step } — строка числа в карточке «Кто есть кто»: чит-меню шагом, с поиском по её имени
        const load = (open, opts) => {
            if (state === 'ready') { if (open && window.__rpgCheats) { if (opts) window.__rpgCheats.open(opts); else window.__rpgCheats.toggle(); } return; }
            openOnLoad = openOnLoad || open;
            if (opts) openWith = opts;
            if (state === 'loading') return;
            state = 'loading';
            const script = document.createElement('script');
            script.src = '/cheats.js' + (__rpgFixesV ? `?v=${encodeURIComponent(__rpgFixesV)}` : '');
            script.onload = () => { state = 'ready'; if (openOnLoad && window.__rpgCheats) window.__rpgCheats.open(openWith); };
            script.onerror = () => { state = 'idle'; console.warn('[RPG Fixes] Чит-меню не загрузилось'); };
            document.body.appendChild(script);
        };
        addMenuItem({ id: '_sys_cheat', icon: 'wand', label: T.cheats, note: () => (cheatsBadge ? T.cheats_on : ''), onClick: () => load(true) });
        // Мосты для остальных частей страницы: клавиша C, сообщение из библиотеки и пункт меню зовут одно и то же; чит-меню
        // после каждого изменения режимов сообщает, остались ли включённые (значок на ⚙)
        window.__rpgOpenCheats = (opts) => load(true, opts);
        window.__rpgCheatsBadge = (on) => {
            cheatsBadge = !!on;
            document.getElementById('_sys_btn')?.classList.toggle('_cheats_on', cheatsBadge);
            renderMenu();
        };
        // C — как наши A, V, M, T: буква наша, только если игра не повесила на неё своё (freeKey); тогда чит-меню — из ⚙
        keyHelp.push({ keyCode: 67, text: T.keys_cheats });
        onOurKey(67, () => load(true));
        // C, нажатая в библиотеке мимо рамки игры, приходит сообщением (GameFrame, RELAY)
        window.addEventListener('message', (e) => {
            if (e.source === window.parent && e.data && e.data.type === 'rpg:key' && e.data.action === 'cheats' && freeKey(67) && !(window.__rpgPanic && window.__rpgPanic.isOn())) load(true);
        });
        // Режимы, включённые в прошлый раз (скорость, сквозь стены, без случайных боёв — ключ тот же, что в cheats.js),
        // работают и после перезапуска: чит-меню грузим сразу, не открывая
        let kept = '';
        try { kept = localStorage.getItem(`rpgCheatsModes_${(window.__RPG && window.__RPG.id) || location.pathname}`) || ''; } catch (e) { /* без хранилища */ }
        cheatsBadge = cheatsKept(kept);
        if (cheatsBadge) document.addEventListener('DOMContentLoaded', () => load(false));
    }

    // Момент запомнен: кадр уезжает в маленького пиксельного мимика в углу игры, тот захлопывается и исчезает (≈0,7 с).
    // Тот же знак 16×16, что в шапке библиотеки (frontend/src/brandGrid.js: MIMIC_GRID, WIDE, SHUT, HALF) — здесь он
    // повторён, потому что страница игры чужая и модулей библиотеки не видит; правят знак — правят и тут. «Уменьшить
    // движение» — без мимика, остаётся только надпись
    const MIMIC_FRAMES = (() => {
        const open = ['................', '...##########...', '..############..', '.##############.', '.##############.', '..#.#.#..#.#.#..', '................',
            '....oo....oo....', '................', '...#.#.##.#.#...', '.##############.', '.######..######.', '.######..######.', '.##############.', '.##############.', '................'];
        const none = '................';
        return {
            wide: [...open.slice(1, 6), none, ...open.slice(6)],
            half: ['................', '................', '................', '...##########...', '..############..', '.##############.', '.##############.', '..#.#.#..#.#.#..',
                '................', '...#.#.##.#.#...', '.##############.', '.######..######.', '.######..######.', '.##############.', '.##############.', '................'],
            shut: ['................', '................', '................', '................', '................', '...##########...', '..############..', '.##############.', '.##############.', '..############..',
                '.##############.', '.######..######.', '.######..######.', '.##############.', '.##############.', '................'],
        };
    })();
    function mimicBite(thumb) {
        if (window.__rpgPanic && window.__rpgPanic.isOn()) return;
        if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        // Мимик садится на ⚙ и на секунду становится её значком: туда ведёт и плашка (shotToast), и там потом искать моменты.
        // Нет кнопки (игра без меню) или её угол заняла панель, где на этом месте крестик, — в углу, как раньше
        const gear = document.getElementById('_sys_btn');
        const gr = gear && getComputedStyle(gear).visibility !== 'hidden' ? gear.getBoundingClientRect() : null;
        const CELL = gr ? 2 : 3;
        const box = document.createElement('div');
        box.style.cssText = gr
            ? `position:fixed;z-index:2147483647;pointer-events:none;display:flex;align-items:center;justify-content:center;border-radius:50%;background:var(--mk-bg-card);box-shadow:0 0 0 1px var(--mk-gold-line-strong);left:${gr.left}px;top:${gr.top}px;width:${gr.width}px;height:${gr.height}px`
            : `position:fixed;z-index:2147483645;pointer-events:none;top:max(14px,env(safe-area-inset-top));left:max(14px,env(safe-area-inset-left));width:${16 * CELL}px;height:${16 * CELL}px`;
        const draw = (grid) => {
            let rects = '';
            grid.forEach((row, y) => { for (let x = 0; x < 16; x += 1) if (row[x] === '#' || row[x] === 'o') rects += `<rect x="${x}" y="${y}" width="1" height="1" fill="${row[x] === 'o' ? '#f0d080' : '#c9a84c'}"/>`; });
            box.innerHTML = `<svg width="${16 * CELL}" height="${16 * CELL}" viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">${rects}</svg>`;
        };
        draw(MIMIC_FRAMES.wide);
        document.body.appendChild(box);
        // Кадр: со всей картинки игры в рот мимика. Есть снимок момента — он, нет — рамка
        const canvas = document.querySelector('canvas');
        const from = canvas ? canvas.getBoundingClientRect() : { left: 0, top: 0, width: innerWidth, height: innerHeight };
        const to = box.getBoundingClientRect();
        const card = document.createElement('div');
        card.style.cssText = `position:fixed;z-index:2147483644;pointer-events:none;left:${from.left}px;top:${from.top}px;width:${from.width}px;height:${from.height}px;`
            + 'border:2px solid var(--mk-gold);background:#000 center/cover no-repeat;transform-origin:0 0;'
            + (/^data:image\//.test(thumb || '') ? `background-image:url(${thumb});` : '');
        document.body.appendChild(card);
        const s = (16 * CELL * 0.6) / Math.max(from.width, 1);
        // Цель — середина рта: у значка на ⚙ рамка по кругу, у мимика в углу — сам знак
        const mx = gr ? to.left + to.width / 2 - 16 * CELL * 0.3 : to.left + 16 * CELL * 0.2;
        const my = gr ? to.top + to.height / 2 - 16 * CELL * 0.1 : to.top + 16 * CELL * 0.45;
        const move = card.animate([
            { transform: 'translate(0,0) scale(1)', opacity: 1 },
            { transform: `translate(${mx - from.left}px,${my - from.top}px) scale(${s})`, opacity: 0.9 },
        ], { duration: 380, easing: 'cubic-bezier(.5,0,.9,.6)', fill: 'forwards' });
        const done = () => { box.remove(); card.remove(); };
        move.onfinish = () => {
            card.remove();
            draw(MIMIC_FRAMES.shut);
            setTimeout(() => draw(MIMIC_FRAMES.half), 100);
            setTimeout(() => draw(MIMIC_FRAMES.shut), 200);
            setTimeout(done, 1100);
        };
        move.oncancel = done;
    }

    // Столбик сообщений (место С): сверху по центру области игры (--rpg-cx: без панели П, она справа). Плашка шириной w, что легла
    // бы на ряд ⌨ ⚙ справа вверху, начинает столбик под ним; плашка цели «Куда идти» — первой, сообщения встают под ней, а плашка
    // после P под ⚙ (полосы сбоку нет) — выше столбика. Раньше всё стояло по центру окна, а под рядом — по ширине окна (760 px): на
    // телефоне лёжа с панелью сообщение ложилось на ⚙ или на саму панель. cx — своя середина плашки, если она не посередине игры
    const colMid = () => { try { return parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--rpg-cx')) || window.innerWidth / 2; } catch (e) { return window.innerWidth / 2; } };
    function colTop(w, { goal = true, cx = 0 } = {}) {
        const box = (el) => {
            if (!el) return null;
            const r = el.getBoundingClientRect();
            if (!(r.width > 0 && r.height > 0)) return null;
            for (let n = el; n && n.nodeType === 1; n = n.parentElement) { const cs = getComputedStyle(n); if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) return null; }
            return r;
        };
        if (!cx) cx = colMid();
        const left = cx - w / 2, right = cx + w / 2;
        const across = (r) => !!r && right > r.left - 12 && left < r.right + 12;
        // Вырез и «островок» iPhone стоя (safe-area сверху 47 px): короткая строка, что не задевает ряд ⌨ ⚙, иначе встала бы под них
        let safeTop = 0;
        try { const probe = document.getElementById('_safe_area_probe'); safeTop = probe ? parseFloat(getComputedStyle(probe).paddingTop) || 0 : 0; } catch (e) { safeTop = 0; }
        // Перемотка закрывает всё, что ниже: сообщение («Оставлено», «Точки уже нет») — под её шапкой, не на заголовке и вкладках
        const rewindHead = goal && box(document.querySelector('#_rewind ._rw_head'));
        if (rewindHead) return Math.round(rewindHead.bottom + 8);
        let top = Math.max(15, safeTop + 8);
        for (const id of ['_sys_btn', '_btn_keys', '_near_btn']) { const r = box(document.getElementById(id)); if (across(r)) top = Math.max(top, r.bottom + 14); }
        // Открытая полоска ⌨ — тоже ряд. Раскрытая клавиатура A–Z — нет: под ней строка легла бы на картинку
        const keys = document.getElementById('_keys_panel');
        if (keys && !keys.classList.contains('_abc')) { const r = box(keys); if (across(r)) top = Math.max(top, r.bottom + 14); }
        // Ряд пульта под ⚙ — до правого края, даже если «момент» и «перемотка» сейчас уступили окну игры: строка не прыгает
        const row = padRow();
        if (row && right > row.left - 12) top = Math.max(top, row.bottom + 14);
        const shot = document.getElementById('_shot');
        // Повторная плашка проявляется из прозрачной — место она занимает уже сейчас, поэтому без box
        if (shot && shot.parentElement === document.body && !shot.classList.contains('_out')) { const r = shot.getBoundingClientRect(); if (across(r)) top = Math.max(top, r.bottom + 8); }
        if (goal) { const r = box(document.querySelector('#_goal ._g_plate')); if (r) top = Math.max(top, r.bottom + 8); }
        return Math.round(top);
    }
    // Ряд пульта под ⚙ (телефон лёжа, картинка на весь экран; setupTouchControls, _row_top): место крайней слева кнопки, «скрыть». Самой её
    // там может не быть (_hide_low), а строка сообщения от этого не прыгает, поэтому считаем от ⚙ — теми же числами, что стили _row_top.
    // Ряда нет — null
    function hideSlot() {
        const g = document.getElementById('_sys_btn').getBoundingClientRect();
        return { left: g.right - 148, right: g.right - 104, top: g.top + 52, bottom: g.top + 96, width: 44, height: 44 };
    }
    function padRow() {
        const el = document.querySelector('#_mob_ctrl._row_top #_btn_hide');
        return el && el.offsetWidth > 0 && getComputedStyle(el).visibility !== 'hidden' ? hideSlot() : null;
    }
    // Короткие сообщения столбика С — одно под другим в постоянном порядке (сообщение, записка на карте, облачный сейв, «Ждём перевод»), все под плашкой
    // цели. Первой — передача предмета (ghosts.js): в ней кнопки, а на ответ полминуты; раньше на «Взять» ложилась записка со своим
    // «Помогло». Раньше каждое вставало на 15 px само по себе, и «Ждём перевод» ложилось ровно на плашку цели и на сообщение
    // (облачный сейв зовёт это ещё при запуске — поэтому без const снаружи функции)
    function stackCol() {
        let next = 0, left = Infinity, right = 0;
        // Под перемоткой видно одно сообщение: ответ о передаче, что застыл под ней, сдвигал бы его на «Играть отсюда»
        const film = document.getElementById('_rewind'), under = !!film && film.style.display !== 'none';
        for (const id of ['_trade_card', '_game_note', '_map_note', '_cloud_sync_ui', '_tl_wait']) {
            const el = document.getElementById(id);
            const on = !!el && el.style.display !== 'none' && (!under || id === '_game_note') && (id !== '_tl_wait' || el.classList.contains('_show'));
            if (!on || !(el.offsetWidth > 0)) continue;
            // Своё место (gameNote, place) — не в столбике: ни он под ним, ни оно под ним
            const own = el._place ? el._place(el) : 0;
            if (own) { el.style.top = `${own}px`; continue; }
            const top = Math.max(colTop(el.offsetWidth), next);
            el.style.top = `${top}px`;
            next = top + el.offsetHeight + 8;
            const r = el.getBoundingClientRect();
            left = Math.min(left, r.left); right = Math.max(right, r.right);
        }
        // Плашка цели и журнал подтормаживаний (на телефоне он вверху) — не в столбике, но кругу «Вместе» место тоже ниже них: он ложился
        // на их крестик и «Стоп»
        let bottom = next - 8;
        for (const el of document.querySelectorAll('#_goal ._g_plate, #_spike_panel')) {
            const r = el.getBoundingClientRect();
            if (!r.width || r.top > window.innerHeight / 2) continue;
            left = Math.min(left, r.left); right = Math.max(right, r.right); bottom = Math.max(bottom, r.bottom);
        }
        colReport(bottom > 0 ? { left, right, bottom } : null);
    }
    // Где столбик — рамке библиотеки: свёрнутое «Играть вместе» и плашка приглашения встают под ним, а не на карточку записки
    // (на телефоне стоя столбик и угол под ⚙ — одно место). Шлём только при изменении; прошлое — свойством функции, не let снаружи:
    // столбик зовут ещё при запуске, до того как строки ниже выполнились
    function colReport(box) {
        if (!FRAMED) return;
        const m = box ? { type: 'rpg:col', on: true, left: Math.round(box.left), right: Math.round(box.right), bottom: Math.round(box.bottom) } : { type: 'rpg:col', on: false };
        const key = JSON.stringify(m);
        if (key === colReport.sent) return;
        colReport.sent = key;
        try { window.parent.postMessage(m, '*'); } catch (e) { /* без рамки */ }
    }
    // Слой призраков (ghosts.js) двигает столбик, когда показывает или убирает карточку записки
    window.__rpgStack = stackCol;

    // Сообщение поверх игры на пару секунд (моменты, сейвы, «скрыть»); ms — сколько держать, если не по длине текста; place(плашка) —
    // своё место, px от верха окна (0 — обычное, столбик С): подсказка о втором касании ответа стоит там, куда смотрят
    function gameNote(text, ms, place) {
        // Игра скрыта (H) — ничего поверх тёмного экрана
        if (window.__rpgPanic && window.__rpgPanic.isOn()) return;
        if (flipping && menuShown()) return;
        let el = document.getElementById('_game_note');
        if (!el) {
            el = document.createElement('div');
            el.id = '_game_note';
            // Общая плашка поверх игры (setupUiLook). Слоем выше перемотки (#_rewind, …640): «Оставлено» и «Этой точки уже нет» — о ней,
            // а под ней их не прочесть
            el.className = '_mk_plate';
            el.style.cssText = 'display:none; position:fixed; top:15px; left:var(--rpg-cx, 50%); transform:translateX(-50%); width:max-content; max-width:min(calc(var(--rpg-aw, 100vw) - 24px), 520px); padding:7px 16px; text-align:center; pointer-events:none;';
            document.body.appendChild(el);
        }
        el.textContent = text;
        el._place = place;
        el.style.zIndex = '2147483641';
        el.style.display = 'block';
        // Вверху справа кнопки клавиатуры и ⚙: плашка, что легла бы на них, опускается под них (столбик С)
        stackCol();
        clearTimeout(gameNote.t);
        gameNote.t = setTimeout(() => { el.style.display = 'none'; stackCol(); }, ms || Math.max(2500, text.length * 60));
    }
    // Записки первого раза (жесты, «Нажмите на имя — кто это») — по одной: место у них общее, вторая стирала первую, а показанными
    // считались обе. Ждут, пока на экране другая строка, карточка клавиш или игру держит наш экран (меню ⚙, перемотка, «Скрыть»)
    function hintWaits() {
        const note = document.getElementById('_game_note');
        return holds.size > 0 || !!document.getElementById('_keys') || (!!note && note.style.display !== 'none');
    }

    // Снимок экрана игры, JPEG (data:): width точек в ширину, 0 — как у игры. Наши окна в него не попадают — только
    // то, что нарисовала игра. В меню (сохранение из меню игры) на экране само меню — берём кадр, который игра запомнила
    // перед его открытием (фон меню): это и есть место, где стоял. actual — кадр как на экране (снимок F8)
    function sceneShot(width = 320, quality = 0.72, actual = false) {
        const c = sceneCanvas(width, actual);
        return c ? c.toDataURL('image/jpeg', quality) : '';
    }
    // Кадр сцены на холсте нужной ширины (0 — как есть) или null. Снимок — в этот же миг: он и есть «этот момент»
    function sceneCanvas(width = 320, actual = false) {
        if (typeof SceneManager === 'undefined' || !SceneManager.snap) return null;
        const scene = SceneManager._scene;
        const onMap = typeof Scene_Map !== 'undefined' && scene instanceof Scene_Map;
        const bg = !onMap && !actual && SceneManager.backgroundBitmap ? SceneManager.backgroundBitmap() : null;
        const bmp = onMap || !bg ? SceneManager.snap() : bg;
        let src = bmp && (bmp.canvas || bmp._canvas);
        // Плагин подменил снимок движка (кадр без холста, как в WILLOW GLEN) — снимаем сцену сами, через PIXI, как движок
        if (!src) {
            const renderer = typeof Graphics !== 'undefined' && ((Graphics.app && Graphics.app.renderer) || Graphics._renderer);
            try { if (renderer && renderer.extract && scene) src = renderer.extract.canvas(scene); } catch (e) { src = null; }
        }
        try {
            if (!src || !src.width || !src.height) return null;
            return scaledCanvas(src, width);
        } finally {
            // Снимок движка — убрать, но только после перерисовки: destroy у MZ обнуляет его холст (кадр выходил пустым)
            if (bmp && bmp !== bg && typeof bmp.destroy === 'function') bmp.destroy();
        }
    }

    function scaledCanvas(src, width) {
        const w = width || src.width;
        const c = document.createElement('canvas');
        c.width = w;
        c.height = Math.max(1, Math.round((w * src.height) / src.width));
        c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
        return c;
    }
    // Сжатие в JPEG — не в кадре игры: toBlob делает его в фоне (toDataURL на большом кадре — заметная заминка)
    function jpegOf(canvas, quality) {
        if (!canvas) return Promise.resolve('');
        return new Promise((resolve) => {
            const sync = () => { try { resolve(canvas.toDataURL('image/jpeg', quality)); } catch (e) { resolve(''); } };
            if (!canvas.toBlob) { sync(); return; }
            try {
                canvas.toBlob((blob) => {
                    if (!blob) { sync(); return; }
                    const reader = new FileReader();
                    reader.onload = () => resolve(String(reader.result || ''));
                    reader.onerror = () => resolve('');
                    reader.readAsDataURL(blob);
                }, 'image/jpeg', quality);
            } catch (e) { sync(); }
        });
    }

    // Сейв загружен (момент или слот) — дальше как экран загрузки игры (Scene_Load): карта заново, если игру обновили,
    // музыка и время игры — как на момент сохранения
    function enterLoadedGame() {
        if (typeof $gameSystem.versionId === 'function' && $gameSystem.versionId() !== $dataSystem.versionId) {
            $gamePlayer.reserveTransfer($gameMap.mapId(), $gamePlayer.x, $gamePlayer.y, $gamePlayer.direction(), 0);
            $gamePlayer.requestMapReload();
        }
        if (typeof AudioManager !== 'undefined' && AudioManager.stopMe) AudioManager.stopMe();
        // Ролик сцены шёл — стоп: после загрузки он остался бы поверх карты
        try {
            if (typeof Graphics !== 'undefined' && Graphics._video && Graphics._onVideoEnd && Graphics.isVideoPlaying && Graphics.isVideoPlaying()) { Graphics._video.pause(); Graphics._onVideoEnd(); }
            else if (typeof Video !== 'undefined' && Video._element && Video._onEnd && Video.isPlaying && Video.isPlaying()) { Video._element.pause(); Video._onEnd(); }
        } catch (e) { /* без ролика */ }
        // Из боя или меню: сцены под ними (карта под боем) — прочь, как при загрузке с титула
        if (SceneManager.clearStack) SceneManager.clearStack();
        SceneManager.goto(Scene_Map);
        if ($gameSystem.onAfterLoad) $gameSystem.onAfterLoad();
    }

    // Объекты игры подменяем только в своей пустой сцене (как Scene_Load у самой игры), не под живой Scene_Map. Иначе
    // старая карта, пока затемняется перед сменой сцены, обновляет уже новые объекты по своим данным карты ($dataMap):
    // событие из сейва не находит себя там — «Game has encountered a bug». Новая Scene_Map потом грузит карту сейва сама
    function inLoadScene(run) {
        return new Promise((resolve, reject) => {
            function Scene_MimikinLoad() { Scene_Base.apply(this, arguments); }
            Scene_MimikinLoad.prototype = Object.create(Scene_Base.prototype);
            Scene_MimikinLoad.prototype.constructor = Scene_MimikinLoad;
            Scene_MimikinLoad.prototype.start = function () {
                Scene_Base.prototype.start.call(this);
                let done;
                try { done = Promise.resolve(run()); } catch (e) { done = Promise.reject(e); }
                done.then(resolve, (e) => {
                    // Не вышло — не оставлять пустой экран: на первый экран игры
                    if (typeof Scene_Title !== 'undefined') SceneManager.goto(Scene_Title);
                    reject(e);
                });
            };
            SceneManager.goto(Scene_MimikinLoad);
        });
    }

    // Игру открыли сразу на моменте или сейве (?mark=, ?slot=): ждём, пока она встанет на первый экран (титул или
    // заставку) и придут сейвы из облака, — тогда fn. Параметр из адреса потом убираем: перезапуск — с начала
    function whenGameShown(fn) {
        const t0 = Date.now();
        // Scene_Boot была и ушла — база загружена: игра уходит с неё, только когда база готова (MV и MZ, Scene_Boot.isReady)
        let booted = false;
        const timer = setInterval(() => {
            if (typeof SceneManager === 'undefined' || typeof DataManager === 'undefined') return;
            const scene = SceneManager._scene;
            // Сцена запущена: в MV — SceneManager._sceneStarted, в MZ такого поля нет — scene.isStarted(). Без этого в
            // играх MZ «Играть отсюда» (момент, сейв) открывало титул и ничего не загружало
            const started = SceneManager._sceneStarted !== undefined ? SceneManager._sceneStarted : !!(scene && scene.isStarted && scene.isStarted());
            const inBoot = typeof Scene_Boot !== 'undefined' && scene instanceof Scene_Boot;
            if (inBoot) booted = true;
            if (!scene || inBoot || SceneManager._nextScene || !started || !(booted || databaseReady(t0))) return;
            // Заставка плагина (Galv_AnimatedSplashScreens — Scene_SplashScreens и подобные) — ещё не первый экран: пока она не
            // доиграла, плагин подменяет любой SceneManager.goto на ещё одну заставку, и загрузка момента тихо пропадала (WILLOW GLEN:
            // «Продолжить на телефоне» и «Играть отсюда» открывали титул). Ждём, пока заставка уйдёт, но не дольше 30 с
            if (/splash/i.test((scene.constructor && scene.constructor.name) || '') && Date.now() - t0 < 30000) return;
            if (cloudApi && !cloudApi.ready() && Date.now() - t0 < 5000) return;
            clearInterval(timer);
            fn();
        }, 100);
        setTimeout(() => clearInterval(timer), 120000);
    }
    // База загружена — по самим файлам ($dataActors…), без DataManager.isDatabaseLoaded(): плагины вешают на неё разбор
    // заметок и повторяют его при каждом вызове (YEP_ElementAbsorb), а сама игра зовёт её только в Scene_Boot. После
    // загрузки плагин предметов (YEP_ItemCore) дописывает в $dataWeapons пустые места — наш повторный вызов падал на
    // null.note, и игра вставала с ошибкой (Winter-Gate). После Scene_Boot база и так есть (booted); файлы смотрим на случай,
    // когда плагин ставит свою первую сцену раньше неё или Scene_Boot прошла между проверками. Файл, который плагин дописал в
    // список, а переменную под него так и не заполнил, ждём не дольше 15 с: иначе «Играть отсюда» молча открыло бы титул
    function databaseReady(t0) {
        if (Date.now() - t0 > 15000) return true;
        try {
            const files = DataManager._databaseFiles;
            return !Array.isArray(files) || files.every((f) => !!window[f.name]);
        } catch (e) { return false; }
    }
    function dropLaunchParam(name) {
        try {
            const params = new URLSearchParams(location.search);
            params.delete(name);
            history.replaceState(history.state, '', `${location.pathname}${params.toString() ? `?${params}` : ''}${location.hash}`);
        } catch (e) { /* адрес остаётся */ }
    }

    // Сейв игры из окна игры в библиотеке («Продолжить с…» → слот): ?slot=<ключ слота>, загружает сам движок
    function setupSlotLaunch() {
        let key = '';
        try { key = new URLSearchParams(location.search).get('slot') || ''; } catch (e) { /* без адреса */ }
        const m = /file(\d+)$/i.exec(key);
        if (!m) return;
        whenGameShown(() => {
            inLoadScene(async () => {
                // MV отвечает сразу (true / false), MZ — обещанием
                const ok = await DataManager.loadGame(Number(m[1]));
                if (ok === false) throw new Error('load');
                enterLoadedGame();
            }).then(() => dropLaunchParam('slot')).catch(() => gameNote(T.slot_load_failed));
        });
    }

    // Сейв, загруженный посреди сообщения, продолжил бы со следующей команды: окна сообщения в сейве нет, и
    // реплика, на которой запомнили, пропала бы. Отматываем самое глубокое событие к началу этой реплики
    // (или выбора) — она покажется снова
    function rewindMessage(interpreter) {
        let it = interpreter;
        while (it && it._childInterpreter && it._childInterpreter._list) it = it._childInterpreter;
        if (!it || it._waitMode !== 'message' || !Array.isArray(it._list)) return false;
        const code = (k) => (it._list[k] ? it._list[k].code : 0);
        const after = it._index;
        let i = after - 1;
        // Выбор, ввод числа или предмета — после текста или сами по себе
        const ask = [102, 103, 104].includes(code(i));
        if (ask) i--;
        while (i > 0 && code(i) === 401) i--;
        if (code(i) === 101) it._index = i;
        else if (ask) it._index = after - 1;
        else return false;
        it._waitMode = '';
        return true;
    }

    // ============================================================================
    // «ЧТО БУДЕТ, ЕСЛИ…»: значки у вариантов выбора. Смотрим ветки команды «Показать выбор» (102): что в ветке идёт сразу,
    // без условий, то и случится, если её выбрать: конец игры (353), возврат к титулу (354), бой (301), перенос на другую
    // карту (201, карта задана числом, а не переменной), сцена (ветка — сама сцена или общее событие сцены, 117). Внутри
    // условий, циклов и вложенных выборов не смотрим: там решает игра, и значок соврал бы. Общее событие раскрываем на два
    // уровня. После выхода из события (115), перехода к метке (119) и выхода из цикла (113) где угодно в ветке дальше не
    // смотрим: следующие команды могут и не пойти. «Уже выбирали» — пара «вопрос, ответ» из «Пути». Рисует setupSceneMarks.
    // Сердце — сцена, которую сервер отметил особо (/hints/…/state, поле heart): вызов общего события из его списка (117) или
    // вариант, который он назвал сам (место, номер команды 102, номер варианта — по словам ветки). Сервер отмечает только там,
    // где у него есть свой список слов; нет списка — нет и сердца, вместо него обычная сцена
    // ============================================================================
    // Один значок на вариант — самый важный. Сердце — сразу после конца игры и титула: его просили видеть и у боя
    const BADGE_RANK = ['over', 'title', 'heart', 'battle', 'scene', 'move', 'seen'];
    // «Опасные» (по умолчанию): без спойлеров сюжета — то, после чего можно проиграть или потерять прогресс, и сердце (его
    // просили видеть сразу, а без отметки сервера его нет)
    const BADGE_DANGER = ['over', 'title', 'heart', 'battle'];
    const badgeShown = (kind, level) => !!kind && (level === 'all' ? BADGE_RANK.includes(kind) : level === 'danger' && BADGE_DANGER.includes(kind));
    // list — команды события, index — где в нём 102; ces — $dataCommonEvents. known: sceneCes — номера общих событий, у
    // которых есть альбом сцены (сервер, /hints/…/state); isScene(cmds) — команды похожи на сцену (sceneOf); mapId — нынешняя
    // карта (перенос по ней же — не «другое место»); seen(i) — этот вариант уже выбирали; heartCes — общие события с сердцем,
    // heart(i) — вариант сервер отметил сердцем сам. Ответ — по номеру варианта вид значка или null
    function choiceBadges(list, index, ces, known = {}) {
        const head = Array.isArray(list) ? list[index] : null;
        if (!head || head.code !== 102 || !Array.isArray(head.parameters) || !Array.isArray(head.parameters[0])) return [];
        const out = head.parameters[0].map(() => null);
        const base = head.indent || 0;
        const sceneCes = known.sceneCes instanceof Set ? known.sceneCes : new Set(known.sceneCes || []);
        const heartCes = known.heartCes instanceof Set ? known.heartCes : new Set(known.heartCes || []);
        const isScene = typeof known.isScene === 'function' ? known.isScene : () => false;
        const put = (i, kind) => { if (out[i] === null || BADGE_RANK.indexOf(kind) < BADGE_RANK.indexOf(out[i])) out[i] = kind; };
        const STOP = 1;
        // Что точно выполнится в cmds[from, to) на уровне indent. STOP — дальше игра не пойдёт (конец игры, титул)
        const sure = (cmds, from, to, indent, depth, found) => {
            for (let k = from; k < to; k++) {
                const c = cmds[k];
                if (!c) continue;
                if (c.code === 115 || c.code === 119 || c.code === 113) return 0;
                if (c.indent !== indent) continue;
                const p = c.parameters || [];
                if (c.code === 353) { found.add('over'); return STOP; }
                if (c.code === 354) { found.add('title'); return STOP; }
                if (c.code === 301) found.add('battle');
                else if (c.code === 201 && p[0] === 0 && Number(p[1]) > 0 && Number(p[1]) !== Number(known.mapId)) found.add('move');
                else if (c.code === 117 && depth < 2) {
                    const id = Number(p[0]);
                    const ce = ces && ces[id];
                    if (heartCes.has(id)) found.add('heart');
                    else if (sceneCes.has(id)) found.add('scene');
                    if (ce && Array.isArray(ce.list)) {
                        if (isScene(ce.list.filter((x) => x && (x.indent || 0) === 0))) found.add('scene');
                        if (sure(ce.list, 0, ce.list.length, 0, depth + 1, found) === STOP) return STOP;
                    }
                }
            }
            return 0;
        };
        let cur = -1;   // номер варианта нынешней ветки; -1 — ветка «Отмена» (её в окне нет) или ещё не ветка
        let start = 0;
        const close = (to) => {
            if (cur < 0 || cur >= out.length) return;
            const found = new Set();
            if (isScene(list.slice(start, to).filter((c) => c && c.indent === base + 1))) found.add('scene');
            if (typeof known.heart === 'function' && known.heart(cur)) found.add('heart');
            sure(list, start, to, base + 1, 0, found);
            for (const kind of found) put(cur, kind);
        };
        for (let k = index + 1; k < list.length; k++) {
            const c = list[k];
            if (!c || c.indent > base) continue;
            if (c.indent < base) break;
            if (c.code === 402 || c.code === 403) {
                close(k);
                cur = c.code === 402 ? Number((c.parameters || [])[0]) : -1;
                start = k + 1;
            } else {
                // 404 — конец выбора; другое на том же уровне — выбор кончился без него (так редактор не пишет)
                close(k);
                break;
            }
        }
        if (typeof known.seen === 'function') out.forEach((_, i) => { if (known.seen(i)) put(i, 'seen'); });
        return out;
    }
    // Значки — линией, как значки меню ⚙ (ICONS), но путём для холста (Path2D): окно выбора — холст игры
    const BADGE_PATH = {
        over: 'M12 3.5c-4.1 0-7 2.9-7 6.8 0 2.3 1 4 2.6 5v3.2h8.8v-3.2c1.6-1 2.6-2.7 2.6-5 0-3.9-2.9-6.8-7-6.8zM10.3 18.5v2M13.7 18.5v2',
        title: 'M6 21V4M6 4h11l-2.5 4L17 12H6',
        battle: 'M5 19L19 5M14 5h5v5M5 5l14 14M5 14v5h5',
        scene: 'M4 6h16v12H4zM10 9.5l4.5 2.5-4.5 2.5z',
        heart: 'M12 20.2C6.6 16.4 4 13.2 4 9.6 4 7 6 5 8.4 5c1.5 0 2.8.7 3.6 1.9C12.8 5.7 14.1 5 15.6 5 18 5 20 7 20 9.6c0 3.6-2.6 6.8-8 10.6z',
        move: 'M12 21s7-6.2 7-11.5a7 7 0 1 0-14 0C5 14.8 12 21 12 21zM14.5 9.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
        seen: 'M5 12.5l4.5 4.5L19 7.5',
    };
    // Мелкое, что на 16 точках линией не прочесть, — заливкой: глаза черепа. Сердце — целиком: среди контурных значков его
    // видно сразу, и контур сердца на 16 точках не спутать с булавкой карты
    const BADGE_FILL = {
        over: 'M7.6 10.8a1.9 1.9 0 1 0 3.8 0a1.9 1.9 0 1 0-3.8 0zM12.6 10.8a1.9 1.9 0 1 0 3.8 0a1.9 1.9 0 1 0-3.8 0z',
        heart: 'M12 20.2C6.6 16.4 4 13.2 4 9.6 4 7 6 5 8.4 5c1.5 0 2.8.7 3.6 1.9C12.8 5.7 14.1 5 15.6 5 18 5 20 7 20 9.6c0 3.6-2.6 6.8-8 10.6z',
    };

    // Вкладка плёнки перемотки для точки. Точки сбоку («До перемотки», «Где вышли», «Перед читом») на путь не встают: после сейва
    // _rpgLast возвращается к предку, и trail() их не находит. Своё прохождение узнаём по line. Раньше так делалось только для
    // «До перемотки»: «Где вышли», снятая при сворачивании вкладки, оказывалась в «Других прохождениях». «Мои» — отдельно:
    // m.kind !== 'auto'; свой момент вне пути здесь — в «Других», а во «Моих» он виден по своему признаку
    const SIDE_WHY = ['back', 'exit', 'cheat'];
    function rewindTab(m, run, line) {
        if (m.kind === 'line') return 'lines';
        const mine = run.has(m.id) || (SIDE_WHY.includes(m.why) && !!m.line && m.line === line);
        return mine ? 'run' : 'other';
    }
    // «Где вышли» — одна на прохождение, самая свежая: сервер хранит три на всякий случай, а на ленте три одинаковых значка мешают
    function lastExits(list) {
        const seen = new Set();
        return [...list].sort((a, b) => b.at - a.at).filter((m) => {
            if (m.kind !== 'auto' || m.why !== 'exit') return true;
            const key = m.line || '';
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });
    }

    // ============================================================================
    // МОМЕНТЫ: «Запомнить момент» — сейв этого мгновения (где угодно, хоть посреди сцены) и снимок экрана на сервер
    // (utils/marks.js); вернуться — из списка здесь же или из окна игры в библиотеке (игра откроется сразу на нём:
    // ?mark=<id>). Это не слот игры: в её списке сохранений моментов нет, и слоты они не занимают. Сохраняться
    // в слоты — меню самой игры
    // ============================================================================
    function setupSceneMarks() {
        const BASE = window.__RPG && window.__RPG.marks;
        if (!BASE) return;   // игра на адресе библиотеки (по-старому) — без закладок
        const url = (rest) => `${BASE}/${encodeURIComponent(GAME_ID)}${rest || ''}`;
        // Коды сообщений — прочь: \N[1], \C[2], и с цифрой перед скобкой — лица и картинки плагинов (\F3[ada_smile] в
        // Hollow), и в угловых (\n<Имя>); игра их ещё не превратила или уже превратила в \x1b. <br> и <WordWrap> — перенос строк (Yanfly)
        const plainText = (s) => String(s || '').replace(/\u2060/g, '').replace(/<(?:br|wordwrap)>/gi, ' ').replace(/(?:\x1b|\\)[A-Za-z]+\d*\[[^\]]*\]|(?:\x1b|\\)[A-Za-z]+\d*<[^>]*>|\x1b|\\[A-Za-z{}|.!<>^$#_-]/g, '').replace(/\s+/g, ' ').trim();
        const short = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
        const mapName = () => {
            try {
                const shown = $gameMap.displayName && $gameMap.displayName();
                if (shown) return plainText(shown);
                const info = typeof $dataMapInfos !== 'undefined' && $dataMapInfos[$gameMap.mapId()];
                return info ? plainText(info.name) : '';
            } catch (e) { return ''; }
        };
        // Подпись — реплика на экране (по ней сцену и узнают), без неё — карта
        const labelNow = () => {
            let text = '';
            try { if ($gameMessage.hasText && $gameMessage.hasText()) text = plainText($gameMessage._texts.join(' ')); } catch (e) { /* без реплики */ }
            return text ? short(text, 70) : mapName();
        };
        // Реплика, как она видна на экране: плагины перевода подменяют allText, а не _texts
        const sayRaw = () => { try { return String($gameMessage.allText ? $gameMessage.allText() : ($gameMessage._texts || []).join('\n')).replace(/\u2060/g, ''); } catch (e) { return ''; } };
        const sayNow = () => plainText(sayRaw());
        // Кто сказал и что — для списка «Реплики», словами экрана: имя — из окна имени (MZ, «\\n<Имя>» плагинов MV) или из подписи первой
        // строкой (правило — speakerLine, как у «Кто есть кто»), герои и переменные — именами и значениями. Спорная подпись остаётся в тексте
        const spokenNow = () => {
            // Плагины раскрывают свои коды в convertEscapeCharacters окна: \en[3] — имя врага, а то и вся реплика ключом (\TEXT_KEY[…]). Зовём её на
            // наследнике окна сообщения: что плагин при этом запишет в «своё» окно, настоящего не коснётся
            const drawn = (t) => {
                try { return String(Window_Base.prototype.convertEscapeCharacters.call(Object.create(SceneManager._scene._messageWindow), t)).replace(/\x1b/g, '\\'); } catch (e) { return t; }
            };
            const seen = (v) => (typeof v === 'string' && window.__RPG && window.__RPG.translateText ? window.__RPG.translateText(v) : v);
            try {
                const said = speakerLine.parse(drawn($gameMessage.speakerName ? $gameMessage.speakerName() : ''), drawn(sayRaw()).split('\n'), {
                    actorOf: (n) => { const a = $gameActors.actor(n); return a ? a.name() : ''; }, partyOf: (n) => { const a = $gameParty.members()[n - 1]; return a ? a.name() : ''; },
                    varOf: (n) => seen($gameVariables.value(n)), unknown: '',
                });
                const text = plainText(said.rows.join(' '));
                if (text) return { who: short(plainText(seen(said.who)), 60), text: short(text, 400) };
            } catch (e) { /* имя не разобрать — реплика целиком */ }
            return { who: '', text: short(sayNow(), 400) };
        };
        const hidden = () => !!(window.__rpgPanic && window.__rpgPanic.isOn());
        // Сейв возможен на карте, не посреди перехода: как у «Запомнить момент» всегда
        const onMapNow = () => {
            const scene = typeof SceneManager !== 'undefined' && SceneManager._scene;
            return typeof Scene_Map !== 'undefined' && scene instanceof Scene_Map && !!$gamePlayer && !$gamePlayer.isTransferring() && !SceneManager._nextScene;
        };
        // Меню самой игры, открытое с карты: сохраняет отсюда и сама игра. Не с титула (там его «Продолжить» — тоже меню), не из боя и не
        // посреди события (магазин, ввод имени)
        const inMenuNow = () => {
            try {
                return SceneManager._scene instanceof Scene_MenuBase && !SceneManager._nextScene && SceneManager._stack.some((S) => S === Scene_Map || S.prototype instanceof Scene_Map)
                    && !$gameParty.inBattle() && !$gameMap.isEventRunning();
            } catch (e) { return false; }
        };
        // Как перед обычным сохранением (музыка, время игры), но счётчик сохранений игры не трогаем: момент — не сохранение
        const saveNow = () => {
            const count = $gameSystem._saveCount;
            try {
                if ($gameSystem.onBeforeSave) $gameSystem.onBeforeSave();
            } finally {
                $gameSystem._saveCount = count;
            }
            return JsonEx.stringify(DataManager.makeSaveContents());
        };

        // Где это состояние на ленте: прохождение (_rpgLine) и последняя точка его истории (_rpgLast) — в самом сейве
        // ($gameSystem): приходят с загрузкой любого сейва, момента или точки и уходят в каждую новую (utils/marks.js:
        // trail). Новая игра — пустой $gameSystem, значит и новое прохождение
        const newId = () => `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8).padEnd(6, '0')}`;
        // Когда нынешнее состояние уже было где-то запомнено — точкой или загрузкой (вопрос при закрытии вкладки)
        let stateAt = Date.now();
        // А когда оно уже есть там, откуда его продолжит «Играть» (frontend/src/resumePoint.js): загрузка, свой момент,
        // сама «Где вышли». «Где вышли» без игры после этого не нужна (загрузили старый слот посмотреть и ушли —
        // «Продолжить» не должно его предлагать; свернули второй раз — та же точка). Точки, что ставит сама игра (перед
        // выбором, сценой, боем, новая карта), не в счёт: «Играть» с них не начинает, а точка выбора встаёт через 450 мс
        // после клавиши, что открыла вопрос, — кто читал вопрос и ушёл («Продолжить на телефоне»), начинал с титула (WILLOW GLEN)
        let keptAt = stateAt;
        // Клавиши, геймпад (Input) и касания; у старых MV времени ввода нет — тогда считаем, что играли (как без условия). clear() (меню ⚙,
        // перемотка, «Скрыть», потеря фокуса) время обнуляет — помним, что было до него (install): иначе «поиграл и ушёл через ⚙»
        // выглядело как «не играл», и «Где вышли» не писалась
        let inputWas = 0;
        const inputAt = () => (typeof Input === 'undefined' || Input.date === undefined ? Infinity
            : Math.max(inputWas, Input.date || 0, (typeof TouchInput !== 'undefined' && TouchInput.date) || 0));
        // Сейв без номера прохождения (сделан до Mimikin, скачан): общее «Раньше». Иначе каждая его загрузка давала бы новое прохождение
        const LEGACY_LINE = 'legacy';
        let knownLine = '';       // прохождение нынешнего состояния: загрузку того же прохождения перемоткой разрывом не отмечаем
        let ownLoad = false;      // загрузка своя (applySave: перемотка, момент, развилка), а не меню игры
        let newGameAsked = false; // «Новая игра» нажата на титуле; без неё setupNewGame зовёт сам движок при запуске
        let startNote = null;     // { how } — разрыв для «Пути», уйдёт, когда карта будет на экране
        const lineNow = () => { if (!$gameSystem._rpgLine) $gameSystem._rpgLine = newId(); return (knownLine = $gameSystem._rpgLine); };

        // Всё, что нужно запомнить, — сразу, в эту же миллисекунду (перед боем мгновение спустя будет уже бой); сжатие
        // кадров и отправка — потом. kind: mark — момент, shot — снимок (на карте становится моментом: сейв есть), auto —
        // точка перемотки. actual — кадр как на экране (снимок P); иначе в меню — карта под ним. side — точка сбоку
        // истории («До перемотки», «Где вышли»; их — и из меню игры): в её сейве путь идёт от неё, а игра дальше — от прежней. null — сейва
        // здесь не сделать. quick — страницу вот-вот заморозят («Где вышли»): сначала сейв, потом кадр 320 точек сразу
        // строкой (toBlob и FileReader могут уже не успеть), чтобы отправка ушла в том же обработчике
        function capture({ kind, why = '', label = '', actual = false, side = false, quick = false }) {
            const saveable = onMapNow() || (side && inMenuNow());
            if (kind !== 'shot' && !saveable) return null;
            const frame = () => { try { return sceneCanvas(quick ? 320 : kind === 'auto' ? 480 : 0, actual); } catch (e) { return null; } };
            let canvas = quick ? null : frame();
            if (kind === 'shot' && !canvas) return null;
            let value = '';
            let chain = {};
            if (saveable) {
                const id = newId();
                const parent = $gameSystem._rpgLast || '';
                chain = { id, parent, line: lineNow() };
                // Своё id — в сейв до сохранения: загрузят эту точку — следующие пойдут от неё. Сейв не вышел — путь как был
                $gameSystem._rpgLast = id;
                try {
                    value = saveNow();
                } catch (e) {
                    $gameSystem._rpgLast = parent;
                    throw e;
                }
                if (side) $gameSystem._rpgLast = parent;
                stateAt = Date.now();
                if (kind !== 'auto' || why === 'exit') keptAt = stateAt;
            }
            let playtime = 0;
            try { playtime = $gameSystem.playtime(); } catch (e) { /* без времени */ }
            // Кто говорил (окно имени или лицо реплики, setupWhois): «Ваши моменты с ней» в окне игры. Данных людей ещё нет — без него
            let who = null;
            try { who = window.__rpgWhoNow ? window.__rpgWhoNow() : null; } catch (e) { who = null; }
            const whoOf = who && who.id ? { who: String(who.id), whoSrc: String(who.src || '').slice(0, 80) } : {};
            if (quick) {
                canvas = frame();
                let small = '';
                try { small = canvas ? canvas.toDataURL('image/jpeg', 0.72) : ''; } catch (e) { small = ''; }
                return { kind, why, label: label || labelNow(), map: mapName(), value, thumb: small, shot: '', playtime, side, ...chain, ...whoOf };
            }
            const thumb = jpegOf(canvas && kind !== 'auto' ? scaledCanvas(canvas, 480) : canvas, 0.75);
            const shot = kind !== 'auto' ? jpegOf(canvas, 0.9) : Promise.resolve('');
            return { kind: kind === 'shot' && saveable ? 'mark' : kind, why, label: label || labelNow(), map: mapName(), value, thumb, shot, playtime, side, ...chain, ...whoOf };
        }
        // Отправка — по очереди: успеем узнать, что точка не записалась, раньше, чем уйдёт следующая от неё. lost — id,
        // которых на сервере нет (не записалась — её предок, сервер дал другой или слил с прежней — тот id): предком
        // следующей станет тот, кто есть, и путь не оборвётся
        const lost = new Map();
        const present = (id) => { let p = id; for (let n = 0; p && lost.has(p) && n < 100; n++) p = lost.get(p); return p || ''; };
        const repoint = (body) => { try { if (body.id && !body.side && $gameSystem._rpgLast === body.id) $gameSystem._rpgLast = present(body.id); } catch (e) { /* без игры */ } };
        let sending = Promise.resolve();
        // Подпись к моменту и «Отменить» — не в очереди: ответ пропал — точки и моменты идут дальше, а ждёт его только уход
        let signing = Promise.resolve();
        // Сервер принял и молчит — ждём минуту, не дольше
        const inTime = () => (typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? { signal: AbortSignal.timeout(60000) } : {});
        function post(body) {
            const run = sending.then(() => send(body));
            sending = run.catch(() => {});
            return run;
        }
        // urgent — «Где вышли» в обработчике сворачивания: мимо очереди (зависший прежний запрос на iOS не держит её) и
        // без await до fetch — кадры уже строки, запрос стартует, пока страницу не заморозили. keepalive переживает
        // закрытие вкладки, но у браузера на него до 64 КБ байтов (не знаков: японские имена и строки — по 3 байта) на всё,
        // что в полёте, — тело больше идёт без него. Браузер всё же отклонил (рядом летит отчёт об ошибке, тоже keepalive) —
        // тот же запрос сразу без keepalive: иначе точка пропала бы, а новой следом не будет (capture уже поставил keptAt)
        async function send(body, { urgent = false } = {}) {
            const { side, ...rest } = body;
            const plain = typeof body.thumb === 'string' && typeof body.shot === 'string';
            const ready = { ...rest, parent: present(body.parent), ...(plain ? {} : { thumb: await body.thumb, shot: await body.shot }) };
            const fail = (err) => {
                if (body.id) lost.set(body.id, ready.parent);
                repoint(body);
                return err;
            };
            let res;
            try {
                // Не держим очередь (inTime): за этой точкой стоят P, «Путь» и «Где вышли»
                const json = JSON.stringify(ready);
                const opts = { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: json, ...inTime() };
                const bytes = typeof Blob !== 'undefined' ? new Blob([json]).size : json.length * 3;
                const keepalive = urgent && bytes < 60000;
                res = await fetch(url(), { ...opts, keepalive }).catch((e) => { if (!keepalive) throw e; return fetch(url(), opts); });
            } catch (e) { throw fail(e); }
            if (res.status === 409) throw fail(Object.assign(new Error('full'), { full: true, limit: Number(res.headers.get('X-Marks-Limit')) || 0 }));
            if (!res.ok) throw fail(new Error(String(res.status)));
            const r = await res.json();
            if (r && r.id && body.id && r.id !== body.id) {
                lost.set(body.id, r.id);
                repoint(body);
            }
            return r;
        }

        // label — своя подпись (чит-меню: «До открытия сцен»), без неё — реплика на экране или карта
        async function remember(label) {
            const prevKept = keptAt;
            const body = capture({ kind: 'mark', label });
            if (!body) { gameNote(T.mark_blocked); return false; }
            const kept = keptAt;
            try {
                const r = await post(body);
                if (r && r.id) journal({ kind: 'shot', label: body.label, mark: r.id });
                gameNote(T.mark_saved);
                return true;
            } catch (e) {
                if (keptAt === kept) keptAt = prevKept;   // как в takeShot
                gameNote(e.full ? T.mark_full : T.mark_failed);
                return false;
            }
        }

        // Точка перемотки «перед читом» (why: cheat) — для чит-меню и «До облегчения»: страховка, к которой можно вернуться, но не свой момент
        // (не в «Мои», не в лимит 200). Встаёт на путь, как обычная: «Это прохождение» её видит. Без плашки и записи в «Путь» — чит-меню
        // скажет своё. → id точки или false
        async function rememberPoint(label) {
            let body = null;
            try { body = capture({ kind: 'auto', why: 'cheat', label }); } catch (e) { body = null; }
            if (!body) return false;
            try {
                const r = await post(body);
                return (r && r.id) || false;
            } catch (e) { return false; }
        }
        // Загрузить точку по id — чит-меню откатывает «Открыть все сцены» из «Последних изменений»
        async function loadPoint(id) {
            // Как в jump(): несохранённое не пропадает — «До перемотки» с текущего места (отправляем, когда точка найдена)
            let back = null;
            try { back = capture({ kind: 'auto', why: 'back', side: true }); } catch (e) { back = null; }
            let json = null, lost = T.rewind_gone;
            try { json = await fetchValue(id); } catch (e) { if (e.message !== '404') lost = T.mark_load_failed; }
            if (!json) { gameNote(lost); return false; }
            if (back) post(back).catch(() => { /* без страховки */ });
            try { await applySave(json); return true; } catch (e) { gameNote(T.mark_load_failed); return false; }
        }

        async function fetchValue(id) {
            const res = await fetch(url(`/${encodeURIComponent(id)}`), { credentials: 'same-origin', cache: 'no-store' });
            if (!res.ok) throw new Error(String(res.status));
            return (await res.json()).value;
        }
        async function fetchList() {
            const res = await fetch(url(), { credentials: 'same-origin', cache: 'no-store' });
            // Сбой — не «точек нет»: человек решил бы, что они пропали (openRewind скажет и предложит повторить)
            if (!res.ok) throw new Error(String(res.status));
            return res.json();
        }
        // Путь к нынешнему состоянию: точки, от которых оно пошло (не ветки, от которых перемотали)
        async function fetchTrail() {
            let from = '';
            try { from = $gameSystem._rpgLast || ''; } catch (e) { /* без игры */ }
            if (!from) return [];
            const res = await fetch(url(`/trail/${encodeURIComponent(from)}`), { credentials: 'same-origin', cache: 'no-store' }).catch(() => null);
            return res && res.ok ? ((await res.json()).trail || []) : [];
        }

        // Загрузить — как экран загрузки игры (Scene_Load): объекты игры из сейва, карта — заново, если игру
        // обновили, музыка и время игры — как в момент сохранения
        // atEdge — снимок реплики на границе (между репликами): интерпретатор ждёт закрытия прежней, а её уже нет — идёт
        // дальше, к следующей. Отматывать его к началу прежней (rewindMessage) не надо
        // Подмена — в пустой сцене (inLoadScene), поэтому обещание: выполнится, когда сейв уже стоит
        function applySave(json, atEdge = false) {
            stateAt = keptAt = Date.now();
            const contents = JsonEx.parse(json);
            return inLoadScene(() => {
                DataManager.createGameObjects();
                // Битый сейв бросает исключение изнутри: без finally флаг залип бы, и загрузка из меню игры прошла бы как своя
                ownLoad = true;
                try { DataManager.extractSaveContents(contents); } finally { ownLoad = false; }
                if (typeof DataManager.correctDataErrors === 'function') DataManager.correctDataErrors();
                if (!atEdge) rewindMessage($gameMap && $gameMap._interpreter);
                // Вернулись — новая карта под ногами не повод ставить точку: она уже есть
                lastAny = lastAt.map = Date.now();
                try { lastMapId = $gameMap.mapId(); } catch (e) { /* без карты */ }
                enterLoadedGame();
            });
        }

        // Дата — на языке меню игры, а не браузера
        const lang = Object.keys(UI_TEXT).find((k) => UI_TEXT[k] === T) || 'ru';
        const when = (at) => { try { return new Date(at).toLocaleString(lang, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); } catch (e) { return ''; } };
        const ago = (at) => {
            const min = Math.floor((Date.now() - at) / 60000);
            if (min < 1) return T.ago_now;
            if (min < 60) return T.ago_min(min);
            if (min < 24 * 60) return T.ago_h(Math.floor(min / 60));
            return when(at);
        };

        // --- Снимок: P, кнопка «Момент» на пульте или пункт меню. На карте — ещё и момент, к нему можно вернуться ---
        // Плашка после P: коротко, что случилось, и что можно сделать — «Подписать», «Отменить» (5 с). Мимик садится на ⚙, плашка —
        // под ней, в чёрной полосе сбоку от игры; нет полосы — у края картинки, маленькая и без тени: картинка игры — главное. Лёжа на
        // полной картинке под ⚙ стоит ряд пульта — плашка слева от него
        let toast = null;
        let marksLimit = 200;   // сколько своих моментов можно (X-Marks-Limit): для «Мест нет: 200 из 200»
        const TIPS_KEY = 'rpgfix_moment_tips';
        const TIPS_SHOWN = 2;
        function buildToast() {
            const style = document.createElement('style');
            style.textContent = `
                #_shot { position: fixed; z-index: 2147483630; right: max(12px, env(safe-area-inset-right)); top: 60px; width: min(340px, calc(100vw - 24px)); padding: 8px; overflow: hidden;
                    border-radius: var(--mk-radius-lg); background: var(--mk-bg-card); border: 1px solid var(--mk-line-window); color: var(--mk-text); font: 500 13px/1.35 var(--mk-font);
                    pointer-events: auto; transition: opacity 0.25s; }
                #_shot, #_shot * { box-sizing: border-box; }
                #_shot [hidden] { display: none !important; }
                #_shot._out { opacity: 0; pointer-events: none; visibility: hidden; transition: opacity 0.25s, visibility 0s 0.25s; }
                #_shot svg { width: 15px; height: 15px; flex: 0 0 auto; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
                #_shot ._t_top { display: flex; gap: 10px; align-items: center; }
                #_shot img { width: 64px; height: 48px; object-fit: cover; border-radius: var(--mk-radius-xs); flex-shrink: 0; background: #000; }
                #_shot b { display: block; color: var(--mk-text); font-size: 14px; font-weight: 600; }
                #_shot small { display: block; margin-top: 2px; color: var(--mk-text-dim); font-size: 12px; }
                #_shot ._t_tip { margin: 8px 2px 0; padding-top: 8px; border-top: 1px solid var(--mk-hair); }
                #_shot ._t_btns { display: flex; gap: 8px; justify-content: flex-end; margin-top: 8px; }
                #_shot button { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 36px; padding: 0 10px; border-radius: var(--mk-radius-sm);
                    border: 1px solid transparent; background: transparent; color: var(--mk-text-dim); font: 600 13px var(--mk-font); text-align: left; cursor: pointer; }
                #_shot button._gold { border-color: var(--mk-gold-line-strong); color: var(--mk-gold-light); }
                #_shot button._fill { border-color: var(--mk-gold); background: var(--mk-gold); color: var(--mk-bg-deep); }
                #_shot button ._mk_key { margin-left: 2px; }
                #_shot button._fill ._mk_key { border-color: rgba(8,7,6,0.35); color: var(--mk-bg-deep); }
                @media (hover: hover) { #_shot button:hover { color: var(--mk-gold-light); } #_shot button._fill:hover { color: var(--mk-bg-deep); background: var(--mk-gold-light); } }
                #_shot button:active { color: var(--mk-gold-light); }
                /* Узкая плашка в полосе сбоку от игры: строки друг под другом, кнопки во всю ширину */
                #_shot._col ._t_top { flex-direction: column; align-items: stretch; gap: 6px; }
                #_shot._col img { width: 100%; height: auto; aspect-ratio: 4 / 3; }
                #_shot._col ._t_btns { flex-direction: column; align-items: stretch; }
                #_shot._col button { justify-content: flex-start; white-space: normal; line-height: 1.2; padding: 6px 6px; gap: 4px; }
                #_shot._col._wide ._t_top { flex-direction: row; align-items: center; }
                #_shot._col._wide img { width: 52px; height: 39px; aspect-ratio: auto; }
                /* Подпись — прямо в плашке; пока пишут, она шире и ложится на угол картинки */
                #_shot ._t_edit { display: none; flex-direction: column; gap: 8px; }
                #_shot._edit { width: min(380px, calc(100vw - 24px)) !important; }
                #_shot._edit:not(._beside) { right: max(12px, env(safe-area-inset-right)) !important; }
                #_shot._edit ._t_view { display: none; }
                /* Открыта панель П — первой строкой в ней, под шапкой (слот __rpgPanel.slot): сдвигает её содержимое, ничего не закрывает */
                html._rpg_pstrip #_shot:not(._inpanel) { top: 12px !important; right: calc(var(--rpg-pw) + 12px) !important; max-width: calc(100vw - var(--rpg-pw) - 24px); }
                #_shot._inpanel, #_shot._inpanel._edit { position: relative; top: auto !important; right: auto !important; width: auto !important; }
                #_shot._edit ._t_edit { display: flex; }
                #_shot ._t_edit input { width: 100%; min-height: 36px; padding: 0 10px; border: 0; border-bottom: 1px solid var(--mk-gold); border-radius: var(--mk-radius-xs) var(--mk-radius-xs) 0 0;
                    background: var(--mk-bg-deep); color: var(--mk-text); font: 400 14px var(--mk-font); outline: none; -webkit-user-select: text; user-select: text; }
                #_shot ._t_edit input::placeholder { color: var(--mk-text-dim); opacity: 1; }
                #_shot ._t_edit ._t_btns { margin-top: 0; }
                @media (hover: none) { #_shot ._mk_key { display: none; } }
                @media (pointer: coarse) { #_shot button, #_shot ._t_edit input { min-height: 44px; } }
                /* Телефон лёжа: плашка короче — без места и подсказки, а кадр — без картинки (она на глазах улетела в ⚙), иначе она доходит до
                   кнопки A на пульте. Текст не режем: в нём сказано, почему это не момент */
                @media (pointer: coarse) and (max-height: 520px) { #_shot[data-kind="moment"] ._s1, #_shot[data-kind="moment"] ._t_tip { display: none; }
                    #_shot[data-kind="frame"] img { display: none; } }
                /* Пока пишут подпись — прозрачная кнопка на весь экран под плашкой (как у «Иду к цели»): касание мимо кончает подпись и дальше
                   не идёт — ни в игру, ни в кнопку под пальцем */
                #_shot ._t_catch { display: none; position: fixed; inset: 0; z-index: -1; width: 100%; height: 100%; padding: 0; border: 0; border-radius: 0; background: transparent; }
                #_shot._edit ._t_catch { display: block; }
                #_shot ._t_timer { position: absolute; left: 0; bottom: 0; width: 100%; height: 2px; background: var(--mk-gold); transform-origin: left; }
                @keyframes _t_run { from { transform: scaleX(1); } to { transform: scaleX(0); } }
                #_flash { position: fixed; inset: 0; z-index: 2147483645; background: var(--mk-flash); opacity: 0; pointer-events: none; transition: opacity 0.35s; }
                @media (prefers-reduced-motion: reduce) { #_shot, #_flash { transition: none; } #_shot ._t_timer { display: none; } }
            `;
            document.head.appendChild(style);
            toast = document.createElement('div');
            toast.id = '_shot';
            toast.setAttribute('role', 'status');
            toast.className = '_out';
            toast.innerHTML = `<div class="_t_view"><div class="_t_top"><img alt=""><div><b></b><small class="_s1"></small></div></div>
                <div class="_t_btns"><button type="button" class="_gold _t_sign">${icon('pencil')}<span></span></button><button type="button" class="_t_undo">${icon('undo')}<span></span></button></div>
                <small class="_t_tip"></small></div>
                <div class="_t_edit"><div class="_t_top"><img alt=""><b></b></div><input type="text" maxlength="80" autocomplete="off" autocapitalize="sentences">
                <div class="_t_btns"><button type="button" class="_t_no"><span></span><kbd class="_mk_key">Esc</kbd></button><button type="button" class="_fill _t_ok"><span></span><kbd class="_mk_key">Enter</kbd></button></div></div>
                <i class="_t_timer"></i><button type="button" class="_t_catch" tabindex="-1"></button>`;
            toast.querySelector('._t_sign span').textContent = T.moment_sign;
            toast.querySelector('._t_undo span').textContent = T.moment_undo;
            toast.querySelector('._t_edit b').textContent = T.moment_sign_title;
            toast.querySelector('._t_no span').textContent = T.moment_sign_cancel;
            toast.querySelector('._t_ok span').textContent = T.moment_sign_ok;
            toast.querySelector('._t_edit input').placeholder = T.moment_sign_ph;
            toast.querySelector('._t_catch').setAttribute('aria-label', T.moment_sign_ok);
            // Касания и клавиши внутри плашки — ей, не игре (как у чит-меню): иначе игра приняла бы их за ход. Кнопка не забирает фокус:
            // иначе пробел в игре снова нажимал бы её
            for (const type of ['mousedown', 'mouseup', 'touchstart', 'touchmove', 'touchend', 'pointerdown', 'pointerup', 'click', 'wheel', 'contextmenu']) {
                toast.addEventListener(type, (e) => { e.stopPropagation(); if (type === 'mousedown' && e.target.closest('button')) e.preventDefault(); });
            }
            const input = toast.querySelector('input');
            input.addEventListener('keydown', (e) => {
                e.stopPropagation();
                if (e.key === 'Enter') { e.preventDefault(); signDone(true); } else if (e.key === 'Escape') { e.preventDefault(); signDone(false); }
            });
            input.addEventListener('keyup', (e) => e.stopPropagation());
            toast.querySelector('._t_sign').addEventListener('click', signOpen);
            toast.querySelector('._t_no').addEventListener('click', () => signDone(false));
            toast.querySelector('._t_ok').addEventListener('click', () => signDone(true));
            toast.querySelector('._t_undo').addEventListener('click', toastUndo);
            // Касание мимо плашки, пока пишут подпись, — записать набранное, как в перемотке («Мои»): так убирают клавиатуру телефона, а
            // не отказываются. Пусто — просто закрыть. Отказ — Esc и «Отмена». Попали в «скрыть» на пульте — заодно и скрыть: ждать
            // второго касания некогда
            toast.querySelector('._t_catch').addEventListener('click', (e) => {
                signDone(true);
                if (window.__rpgPanic && document.elementsFromPoint(e.clientX, e.clientY).some((el) => el.id === '_btn_hide')) window.__rpgPanic.set(true);
            });
            // Мышь пришла на плашку или к ней дошли клавишей Tab — человек читает: не гаснет, пока не уйдёт. Ведут мышью, а не просто
            // лежит она там: плашка, всплывшая под забытой мышью, гаснет как обычно, а клавиша игры отпускает и удержанную
            const hold = (on) => {
                if (toast.classList.contains('_out') || toast.classList.contains('_edit') || !!toast._held === on) return;
                toast._held = on;
                if (!on) { armToast(2500); return; }
                clearTimeout(shotToast.t);
                toast.querySelector('._t_timer').style.animation = 'none';
            };
            toast.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') hold(true); });
            toast.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') hold(false); });
            toast.addEventListener('focusin', () => hold(true));
            toast.addEventListener('focusout', () => hold(false));
            window.addEventListener('keydown', (e) => { if (!toast.contains(e.target)) hold(false); }, true);
            document.body.appendChild(toast);
        }
        function hideToast() {
            if (!toast) return;
            clearTimeout(shotToast.t);
            toast._held = false;
            // Поле подписи прячется вместе с плашкой, а фокус остаётся в нём до следующего кадра: Backspace и P сразу после Enter
            // ушли бы в скрытое поле. Фокус — прочь
            try { if (toast.contains(document.activeElement)) document.activeElement.blur(); } catch (e) { /* без фокуса */ }
            toast.classList.add('_out');
            toast.classList.remove('_edit');
            document.getElementById('_mob_ctrl')?.classList.remove('_toast_on');
            goalPlace();
            if (FRAMED) try { window.parent.postMessage({ type: 'rpg:toast', on: false }, '*'); } catch (e) { /* без рамки */ }
            // В панели П плашка стоит в потоке, первой строкой: спрятанная, она держала бы пустое место над карточкой — и при следующем
            // открытии панели тоже. Догорела (0,25 с) — обратно в body; снова показали раньше — остаётся
            if (toast.classList.contains('_inpanel')) {
                clearTimeout(hideToast.t);
                hideToast.t = setTimeout(() => { if (toast.classList.contains('_out')) toastOut(); }, 260);
            }
        }
        // Плашка цели «Куда идти» и сообщения (просьба о передаче, записка) стоят под этой: появилась, выросла (подпись) или ушла —
        // встают заново. Цели на экране нет — столбик сдвигаем сами (с ней это делает setupGoal)
        const goalPlace = () => { if (window.__rpgGoalPlace) window.__rpgGoalPlace(); stackCol(); };
        const toastOut = () => { toast.classList.remove('_inpanel'); document.body.appendChild(toast); };
        // Панель в месте П сменилась (шаг, «‹», ×): видимая плашка идёт за ней — в слот новой панели или под ⚙, если панелей больше нет.
        // Иначе она оставалась в спрятанной панели (ни «Подписать», ни «Отменить», а место под шапкой занято) или лежала на открытой
        function toastFollow() {
            if (!toast) return;
            if (toast.classList.contains('_out')) { if (toast.classList.contains('_inpanel')) toastOut(); return; }
            placeToast();
            goalPlace();
            tellToast();
        }
        // «Играть вместе» в рамке, свёрнутое в угол области игры, уходит из-под плашки, только пока она лежит на игре (GameFrame): вниз, а
        // если плашка стоит слева от кнопок угла (placeToast) — левее неё: внизу круг лёг бы на ответы. В чёрной полосе лёжа — тоже левее:
        // под плашкой там Z, X, A и ». right — сколько точек от правого края
        function tellToast() {
            if (!FRAMED) return;
            const r = toast.getBoundingClientRect(), beside = toast.classList.contains('_beside') || (toast.classList.contains('_col') && window.innerHeight < 500);
            try { window.parent.postMessage(toast.classList.contains('_inpanel') ? { type: 'rpg:toast', on: false } : { type: 'rpg:toast', on: true, bottom: Math.round(r.bottom), right: beside ? Math.round(window.innerWidth - r.left) : 0 }, '*'); } catch (e) { /* без рамки */ }
        }
        function armToast(ms) {
            clearTimeout(shotToast.t);
            const bar = toast.querySelector('._t_timer');
            bar.style.animation = 'none';
            void bar.offsetWidth;
            bar.style.animation = `_t_run ${ms}ms linear forwards`;
            shotToast.t = setTimeout(hideToast, ms);
        }
        // Где встать: под ⚙. Справа от картинки чёрная полоса (4:3 в широком окне, телефон лёжа) — плашка в ней, в ширину полосы;
        // полосы нет (телефон стоя: над игрой, а не сбоку) — у края, обычной ширины
        function placeToast() {
            // Открыта панель П — первой строкой в ней, под шапкой, а не поверх угла игры
            const slot = window.__rpgPanel && window.__rpgPanel.slot();
            if (slot) {
                if (toast.parentElement !== slot) slot.prepend(toast);
                toast.classList.add('_inpanel');
                toast.classList.remove('_col', '_wide', '_beside');
                toast.style.top = toast.style.width = toast.style.right = '';
                document.getElementById('_mob_ctrl')?.classList.remove('_toast_on');
                return;
            }
            if (toast.parentElement !== document.body) document.body.appendChild(toast);
            toast.classList.remove('_inpanel');
            const gear = document.getElementById('_sys_btn');
            const gr = gear ? gear.getBoundingClientRect() : null;
            const canvas = document.querySelector('canvas');
            const cr = canvas ? canvas.getBoundingClientRect() : null;
            // Полоса справа — «Играть вместе»: её рисует рамка, слота в ней нет, а место рядом с картинкой заняла она (стиль _rpg_pstrip)
            const bar = cr && !document.documentElement.classList.contains('_rpg_pstrip') ? Math.max(0, window.innerWidth - cr.right) : 0;
            const col = bar >= 100;
            // Под ⚙ ряд пульта (лёжа, картинка на весь экран) — плашка встаёт слева от кнопок угла: «скрыть» нужна и в эти пять секунд
            const row = padRow();
            const away = row ? Math.round(window.innerWidth - row.left + 8) : 0;
            toast.classList.toggle('_beside', !!row);
            if (row) {
                toast.classList.remove('_col', '_wide');
                toast.style.top = `${Math.round(gr ? gr.top : 12)}px`;
                toast.style.width = `min(340px, calc(100vw - ${away + 12}px))`;
                toast.style.right = `${away}px`;
                document.getElementById('_mob_ctrl')?.classList.remove('_toast_on');
                return;
            }
            toast.style.top = `${gr ? Math.round(gr.bottom + 8) : 60}px`;
            toast.classList.toggle('_col', col);
            toast.classList.toggle('_wide', col && bar >= 150);
            toast.style.width = col ? `${Math.min(bar - 16, 240)}px` : '';
            toast.style.right = col ? '8px' : '';
            // Кнопки «момент» и «перемотка» на пульте стоят в той же полосе — на время плашки уступают ей место
            document.getElementById('_mob_ctrl')?.classList.toggle('_toast_on', col);
        }
        // kind: moment — момент сохранён; frame — только кадр (в бою и в меню игру не сохранить); full — мест нет
        function shotToast(thumb, { kind = 'moment', id = '', place = '', note = '', battleKept = false, prevKept = 0 } = {}) {
            // Памятка клавиш и плашка встают в одно место: с экранных кнопок P не прячет памятку, и тексты шли друг через друга
            document.getElementById('_keys')?.remove();
            if (!toast) buildToast();
            toast._id = id;
            toast._kind = kind;
            toast._battleKept = battleKept;
            toast._prevKept = prevKept;
            toast.dataset.kind = kind;
            toast.classList.remove('_edit');
            for (const img of toast.querySelectorAll('img')) { img.src = thumb || ''; img.style.display = thumb ? '' : 'none'; }
            toast.querySelector('._t_view b').textContent = kind === 'full' ? T.moment_full : kind === 'frame' ? T.shot_frame : T.moment_saved;
            const sub = toast.querySelector('._s1');
            sub.textContent = kind === 'full' ? T.moment_full_sub(marksLimit) : kind === 'frame' ? note : place;
            sub.hidden = !sub.textContent;
            // Инструкция — только первые два раза: дальше человек знает, где искать
            let tips = 0;
            try { tips = Number(localStorage.getItem(TIPS_KEY)) || 0; } catch (e) { tips = TIPS_SHOWN; }
            const tip = kind === 'moment' && tips < TIPS_SHOWN;
            if (tip) { try { localStorage.setItem(TIPS_KEY, String(tips + 1)); } catch (e) { /* без хранилища — покажем и в следующий раз */ } }
            const tipEl = toast.querySelector('._t_tip');
            tipEl.hidden = !tip && kind !== 'full';
            // Мест нет — вместо подсказки: что делать (кнопки «Убрать лишние» нет, пока окно игры не умеет открывать «Моменты» по сообщению)
            tipEl.textContent = kind === 'full' ? T.moment_full_hint : window.matchMedia && matchMedia('(pointer: coarse)').matches ? T.moment_tip_touch : T.moment_tip;
            toast.querySelector('._t_sign').hidden = kind !== 'moment';
            toast.querySelector('._t_undo').hidden = kind === 'full';
            placeToast();
            toast.classList.remove('_out');
            toast._held = false;
            goalPlace();
            // Мест нет — дольше: человеку нужно успеть прочитать, что делать
            armToast(kind === 'full' ? 8000 : tip ? 8000 : 5000);
            tellToast();
        }
        function signOpen() {
            if (!toast || !toast._id) return;
            const input = toast.querySelector('input');
            input.value = '';
            // Поле шире полосы сбоку: плашка — обычная, снимок слева от заголовка, кнопки в ряд (в панели П — как была)
            toast.classList.remove('_col', '_wide');
            toast.classList.add('_edit');
            // Пока пишут — плашка не гаснет
            clearTimeout(shotToast.t);
            toast.querySelector('._t_timer').style.animation = 'none';
            input.focus();
            goalPlace();
            tellToast();
        }
        async function toastCall(method, body) {
            if (!toast || !toast._id) return false;
            try {
                const run = fetch(url(`/${encodeURIComponent(toast._id)}`), { method, credentials: 'same-origin', ...inTime(), ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
                signing = Promise.all([signing, run]).catch(() => {});   // уходят из игры — ждём и его (leaveHooks)
                return (await run).ok;
            } catch (e) { return false; }
        }
        async function signDone(save) {
            const label = toast.querySelector('input').value.trim().slice(0, 80);
            if (!save || !label) { hideToast(); return; }
            // Плашка закрывается сразу, не дожидаясь сервера: пока ответа нет, фокус сидел бы в поле, и Backspace или P, нажатые
            // следом, ушли бы в него, а не в игру
            hideToast();
            const ok = await toastCall('PATCH', { label });
            gameNote(ok ? T.moment_signed : T.moment_sign_failed);
        }
        uppers.push(() => { if (!toast || !toast.classList.contains('_edit')) return false; signDone(true); return true; });
        // «Отменить»: момент (или кадр) уходит в корзину — в окне игры его можно вернуть
        async function toastUndo() {
            const { _kind: kind, _prevKept: prevKept, _battleKept: battleKept } = toast;
            const call = toastCall('DELETE');
            // Сразу, как у подписи: второе касание «Отменить» убирало уже убранное и говорило «Не убралось»
            hideToast();
            const ok = await call;
            // Момент убран — «Где вышли» снова пишется: без этого точка выхода сразу после P-и-«Отменить» пропадала бы
            if (ok && kind === 'moment') keptAt = prevKept;
            gameNote(ok ? (kind === 'frame' ? (battleKept ? T.frame_undone_battle : T.frame_undone) : T.moment_undone) : T.moment_undo_failed);
        }
        // Вспышка, как у фотоаппарата: понятно, что кадр снят, ещё до ответа сервера
        function flash() {
            let el = document.getElementById('_flash');
            if (!el) { el = document.createElement('div'); el.id = '_flash'; document.body.appendChild(el); }
            el.style.transition = 'none';
            el.style.opacity = '0.45';
            requestAnimationFrame(() => requestAnimationFrame(() => { el.style.transition = ''; el.style.opacity = '0'; }));
        }
        let shooting = false;
        const inBattleNow = () => { try { return !!$gameParty.inBattle(); } catch (e) { return false; } };
        // P в бою: сохранить игру нельзя, но точка «перед боем» этого боя уже есть — она и становится моментом («Оставить»).
        // 'kept' — стала, 'full' — мест нет, '' — точки нет (другой бой, пауза 30 с между точками, давно)
        async function keepBattlePoint() {
            const bp = battlePoint;
            let troop = 0;
            try { troop = Number($gameTroop._troopId) || 0; } catch (e) { troop = 0; }
            if (!inBattleNow() || !bp || bp.troop !== troop || Date.now() - bp.at > 30 * 60e3) return '';
            const id = await bp.point;
            if (!id) return '';
            try {
                const res = await fetch(url(`/${encodeURIComponent(id)}/keep`), { method: 'POST', credentials: 'same-origin' });
                return res.ok ? 'kept' : res.status === 409 ? 'full' : '';
            } catch (e) { return ''; }
        }
        async function takeShot() {
            if (shooting || hidden() || typeof SceneManager === 'undefined' || !SceneManager._scene) return;
            // Стили плашки и вспышки — до первой вспышки: без них она встала бы в поток страницы
            if (!toast) buildToast();
            let body = null;
            const prevKept = keptAt;
            try { body = capture({ kind: 'shot', actual: true }); } catch (e) { body = null; }
            if (!body) { gameNote(T.shot_failed); return; }
            const kept = keptAt;
            flash();
            shooting = true;
            try {
                const r = await post(body);
                if (r && r.id) journal({ kind: 'shot', label: body.label, mark: r.id });
                const pic = (await body.thumb) || (await body.shot);
                const moment = body.kind === 'mark';
                let note = '';
                let battleKept = false;
                if (!moment) {
                    // Честно: это кадр, не момент. В бою — ещё и точка перед боем становится моментом
                    const kept = await keepBattlePoint();
                    battleKept = kept === 'kept';
                    note = kept === 'kept' ? T.frame_battle : kept === 'full' ? T.mark_full : inBattleNow() ? T.frame_battle_none : T.frame_menu;
                }
                shotToast(pic, { kind: moment ? 'moment' : 'frame', id: (r && r.id) || body.id || '', place: body.map, note, battleKept, prevKept });
                mimicBite(pic);
            } catch (e) {
                // Момента нет — «Где вышли» снова пишется, как после «Отменить» (если тем временем не загрузили другое место)
                if (keptAt === kept) keptAt = prevKept;
                if (e.limit) marksLimit = e.limit;
                // Мест нет — плашка с «Убрать лишние»; кадру вместо момента хватит строки
                if (e.full && body.kind === 'mark') shotToast((await body.thumb) || '', { kind: 'full' });
                else gameNote(e.full ? (body.kind === 'mark' ? T.mark_full : T.shots_full) : T.mark_failed);
            } finally {
                shooting = false;
            }
        }

        // --- Перемотка: точки ставит сама игра ---
        // Перед сценой, перед каждым выбором и перед боем — это ровно те места, куда хочется вернуться после проигрыша
        // или не того ответа. Новая карта и время (10 минут игры) — не следом за другой точкой. Та же сцена или тот же
        // вопрос снова (меню из выборов, повторяющееся событие) — точка уже есть. Хранит сервер — у каждой причины свой
        // запас (utils/marks.js)
        const GAP = { timer: 10 * 60e3, map: 2 * 60e3, battle: 30e3, choice: 1500, scene: 5e3 };
        const lastAt = {};
        const lastKey = {};
        let lastAny = 0;
        let lastMapId = 0;
        let played = 0;
        const NONE = Promise.resolve(null);
        // Точка «перед боем» последнего боя: P в бою (кадр) делает её моментом. point — обещание id точки или null (отсекла пауза 30 с)
        let battlePoint = null;
        // force — точка перед необратимым выбором: повторная смерть с тем же вопросом не должна терять закреп из-за отсечек
        function autoPoint(why, label, key = label, force = false) {
            if (hidden()) return NONE;
            const now = Date.now();
            if (!force && now - (lastAt[why] || 0) < GAP[why]) return NONE;
            // Та же сцена снова — не раньше чем через полчаса (автозапуск, который не гасит себя); тот же вопрос — 5 минут
            if (!force && key && lastKey[why] === key && now - (lastAt[why] || 0) < (why === 'scene' ? 30 : 5) * 60e3) return NONE;
            if ((why === 'timer' || why === 'map') && now - lastAny < 60e3) return NONE;
            let body = null;
            try { body = capture({ kind: 'auto', why, label }); } catch (e) { body = null; }
            if (!body) return NONE;
            lastAt[why] = lastAny = now;
            lastKey[why] = key;
            played = 0;
            // Не записалась — следующая будет
            const point = post(body).then((r) => (r && r.id) || null, () => null);
            // Недавние точки сцены и выбора: концовка находится уже после факта, закрепить надо ту, что была перед ней
            if (why === 'scene' || why === 'choice') { recentPoints.push({ why, at: now, point }); if (recentPoints.length > 6) recentPoints.shift(); }
            return point;
        }
        const recentPoints = [];
        // Закрепить точку перед необратимым: сервер её не стирает и не отдаёт на удаление (utils/marks.js, pin). Тихая строка
        // не чаще раза в 5 минут; quiet — когда рядом своя надпись (концовка)
        let pinNoteAt = 0;
        function pinPoint(id, quiet) {
            return fetch(url(`/${encodeURIComponent(id)}/pin`), { method: 'POST', credentials: 'same-origin' }).then((r) => {
                if (!r.ok || quiet || Date.now() - pinNoteAt < 5 * 60e3) return;
                pinNoteAt = Date.now();
                gameNote(T.pin_saved);
            }, () => {});
        }
        // --- «Путь» по игре (utils/journal.js): новые локации, сцены, выборы с ответом, бои, свои снимки. Повторы отсеивает
        // сервер (локация и сцена — в первый раз, бои подряд — одной записью). Не записалось — не беда: это не сейв
        const JOURNAL = window.__RPG && window.__RPG.journal;
        const jurl = (rest) => `${JOURNAL}/${encodeURIComponent(GAME_ID)}${rest || ''}`;
        const sendJson = (to, body) => fetch(to, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
            .then((r) => (r.ok ? r.json() : null), () => null);
        // Где и когда — в миг события: запись может уйти позже (сцена ждёт свою точку перемотки), игра уже уйдёт дальше
        function snapshot() {
            const snap = { t: Date.now(), map: '', mapId: 0, playtime: 0 };
            try { snap.playtime = $gameSystem.playtime(); } catch (e) { /* без времени */ }
            try { snap.map = mapName(); snap.mapId = $gameMap.mapId(); } catch (e) { /* без карты */ }
            // Номер берём в миг события: запись может уйти позже, а прохождение за это время сменится
            try { snap.line = lineNow(); } catch (e) { /* без игры */ }
            return snap;
        }
        function journal(entry, snap = snapshot()) {
            if (!JOURNAL) return NONE;
            const { t, ...where } = snap;
            return sendJson(jurl(), { ...where, ...entry, ago: Date.now() - t });
        }
        // Сцена: запись, а кадр — через 3 с, когда на экране уже сама сцена, а не карта перед ней
        let lastSceneAt = 0;
        let lastSceneLabel = '';
        function sceneJournal(label, key, point) {
            const snap = snapshot();
            lastSceneAt = Date.now();
            lastSceneLabel = label;
            point.then((id) => journal({ kind: 'scene', label, key, ...(id ? { point: id } : {}) }, snap)).then((r) => {
                if (!r || !r.id || r.skipped) return;
                // Сцена уже была в другом прохождении: кадр снимаем (в этом он свой), подсказки не меняются
                if (!r.again) reloadHintState();
                setTimeout(() => {
                    let thumb = '';
                    try { thumb = sceneShot(240, 0.7, true); } catch (e) { /* без кадра */ }
                    if (thumb) sendJson(jurl(`/${encodeURIComponent(r.id)}/thumb`), { thumb });
                }, 3000);
            });
        }
        // --- Концовки (api/src/utils/endings.js: те же ENDING_CUT и ENDING_CORE, тест следит, чтобы совпадали). Концовка — окно
        // сообщения, где ЦЕЛИКОМ её название («BAD END 3», «THE END», エンド): слово «end» внутри фразы не в счёт. Или возврат на
        // титул из события, что показало сцену (команда 354): так кончаются игры без надписи. Сервер пишет концовку один раз
        // по ключу и отвечает, какая она по счёту и сколько их в данных (total пуст — не знаем): надпись в углу — ответом
        const ENDING_CUT = /^[\s\p{P}\p{S}]+|[\s\p{P}\p{S}]+$/gu;
        const ENDING_CORE = /^(?:(?:the|bad|good|true|normal|happy|sad|bitter(?:sweet)?|secret|hidden|false|best|worst|neutral|final|extra|special|dark|pure|route|plain)\s+){0,2}end(?:e|ing)?(?:\s*(?:no\.?|[#№])?\s*(?:\d{1,3}|[ivx]{1,4})|\s+[a-z])?(?:\s*[:：\-–—]\s*\S.{0,30})?$|^(?:[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー\w]{0,10})?(?:エンド|エンディング)\s*[#№＃]?\s*[0-9０-９一二三四五六七八九十]{0,3}$|^(?:おしまい|終わり|終|完|fin|owari)$|^\p{Script=Han}{0,4}(?:结局|結局)\s*[0-9０-９一二三四五六七八九十]{0,3}$|^(?:(?:плохая|хорошая|истинная|нормальная|секретная|скрытая|счастливая|настоящая|обычная)\s+)?(?:конец|концовка)(?:\s*[#№]?\s*\d{1,3})?$/iu;
        let endingAt = 0;
        // Свежая точка «перед сценой» или «перед выбором» (не старше 15 минут): до концовки игра шла от неё
        const pointBeforeEnding = () => {
            const near = recentPoints.filter((p) => Date.now() - p.at < 15 * 60e3).pop();
            return near ? near.point : NONE;
        };
        function endingFound(label, key) {
            endingAt = Date.now();
            // Место и время — в миг концовки, а не когда ответит сервер; точку ждём недолго: запись важнее закрепа
            const snap = snapshot();
            Promise.race([pointBeforeEnding().catch(() => null), new Promise((done) => setTimeout(() => done(null), 1500))])
                .then((point) => journal({ kind: 'ending', label: short(label, 60), key, ...(point ? { point } : {}) }, snap).then((r) => [r, point])).then(([r, point]) => {
                if (!r || !r.id || r.skipped) return;
                // Концовка новая — точка перед ней не сотрётся: к ней можно вернуться из «Пути» («Играть отсюда»)
                if (point) { try { pinPoint(point, true); } catch (e) { /* без закрепа */ } }
                // Концовка уже была в другом прохождении — не находка: закреп и кадр есть, надписи в углу нет
                if (!r.again) gameNote(T.ending_found(r.n || 1, r.total || 0));
                // Кадр — через секунду: надпись концовки уже на экране
                setTimeout(() => {
                    let thumb = '';
                    try { thumb = sceneShot(240, 0.7, true); } catch (e) { /* без кадра */ }
                    if (thumb) sendJson(jurl(`/${encodeURIComponent(r.id)}/thumb`), { thumb });
                }, 1000);
            });
        }
        function endingInText(raw) {
            const flat = plainText(raw);
            if (!flat || flat.length > 48) return;
            const core = flat.replace(ENDING_CUT, '');
            if (core && ENDING_CORE.test(core)) endingFound(core, `text:${core.toLowerCase()}`);
        }
        let lastChoice = null;   // { at, point } — точка «перед выбором», к ней пойдёт ответ

        // Сцена — событие с разговором (4+ реплики) или с картинкой и текстом; разговор с прохожим в пару фраз — нет.
        // Подпись — первая реплика
        const sceneOf = (list) => {
            if (!Array.isArray(list)) return null;
            let texts = 0;
            let pictures = 0;
            let first = '';
            for (const c of list) {
                if (!c) continue;
                if (c.code === 101) texts++;
                else if (c.code === 231) pictures++;
                else if (c.code === 401 && !first) first = plainText(c.parameters && c.parameters[0]);
            }
            return texts >= 4 || (pictures > 0 && texts > 0) ? short(first, 70) : null;
        };
        // «Ещё не видели» («Путь»): сколько сцен комнаты воспоминаний открыто — тот же разбор, что у чит-меню (cheats.js:
        // roomStatus). Через 3 минуты игры, потом раз в 40: карты он читает фоном, пачками с паузой, — не на старте
        let roomPlayed = 0;
        let roomNext = 3 * 60e3;
        let roomBusy = false;
        let roomFails = 0;
        const loadCheats = () => new Promise((resolve, reject) => {
            if (window.__rpgCheats) { resolve(window.__rpgCheats); return; }
            const script = document.createElement('script');
            script.src = '/cheats.js' + (__rpgFixesV ? `?v=${encodeURIComponent(__rpgFixesV)}` : '');
            script.onload = () => (window.__rpgCheats ? resolve(window.__rpgCheats) : reject(new Error('cheats')));
            script.onerror = () => reject(new Error('cheats'));
            document.body.appendChild(script);
        });
        async function roomScan() {
            if (!JOURNAL || roomBusy) return null;
            roomBusy = true;
            try {
                const cheats = await loadCheats();
                if (!cheats.roomStatus) return null;
                const status = await cheats.roomStatus({ pace: 30 });
                await sendJson(jurl('/room'), status);
                roomFails = 0;
                return status;
            } catch (e) {
                // Карты прочитались не все (сеть, сервер занят) или разбор не сошёлся — ещё раз через 5, потом 20 минут, дальше
                // как обычно, раз в 40: у игры с битой картой не перечитывать все карты каждые 5 минут. Причина — здесь
                console.warn('[RPG Fixes] «Ещё не видели» не посчитано:', e && e.message);
                roomPlayed = 0;
                roomFails++;
                roomNext = (roomFails === 1 ? 5 : roomFails === 2 ? 20 : 40) * 60e3;
                return null;
            } finally {
                roomBusy = false;
            }
        }
        // Время — только игры: вкладка видна, игра не скрыта и стоит на карте
        setInterval(() => {
            if (document.visibilityState !== 'visible' || hidden() || !onMapNow()) return;
            played += 15e3;
            roomPlayed += 15e3;
            if (played >= GAP.timer) autoPoint('timer', '');
            if (roomPlayed >= roomNext) { roomPlayed = 0; roomNext = 40 * 60e3; roomScan(); }
        }, 15e3);
        // --- «Что будет, если…» (значки у выбора, choiceBadges) и «Сцена рядом». Что сервер знает о прохождении этого человека
        // (routes/play.js, /hints/…/state): какие ответы он уже давал, какие общие события — сцены, на каких картах есть сцены,
        // которых он не видел. Нет ответа (старый сервер, игра без «Подсказок») — значки только по самим веткам, без строки
        const HINTS = window.__RPG && window.__RPG.hints;
        // Сердце (сервер, поле heart): общие события, варианты «место:номер 102:вариант» и подпись под уровнями значков
        const hintState = { chosen: new Set(), sceneCes: new Set(), unseenMaps: new Set(), heartCes: new Set(), heartChoices: new Set(), heartHint: '' };
        const pairKey = (question, answer) => `${question}\n${answer}`;
        let stateTurn = 0;
        function loadHintState() {
            if (!HINTS) return;
            const turn = ++stateTurn;
            fetch(`${HINTS}/${encodeURIComponent(GAME_ID)}/state`, { credentials: 'same-origin', cache: 'no-store' })
                .then((res) => (res.ok ? res.json() : null))
                .then((st) => {
                    if (!st || turn !== stateTurn) return;
                    // Ответы только прибавляются: ответы этой вкладки (onChoice) новее того, что знал сервер
                    for (const pair of Array.isArray(st.chosen) ? st.chosen : []) if (Array.isArray(pair) && pair[1] != null) hintState.chosen.add(pairKey(pair[0], pair[1]));
                    hintState.sceneCes = new Set((Array.isArray(st.sceneCes) ? st.sceneCes : []).map(Number));
                    hintState.unseenMaps = new Set((Array.isArray(st.unseenMaps) ? st.unseenMaps : []).map(Number));
                    const heart = st.heart && typeof st.heart === 'object' ? st.heart : {};
                    hintState.heartCes = new Set((Array.isArray(heart.ces) ? heart.ces : []).map(Number));
                    hintState.heartChoices = new Set((Array.isArray(heart.choices) ? heart.choices : []).map(String));
                    const lang = Object.keys(UI_TEXT).find((k) => UI_TEXT[k] === T) || 'en';
                    hintState.heartHint = heart.hint && typeof heart.hint[lang] === 'string' ? heart.hint[lang] : '';
                    if (onMapNow()) nearScene($gameMap.mapId());
                })
                .catch(() => { /* без подсказок прохождения */ });
        }
        // Новая сцена в «Пути» — карта с ней могла стать «всё видели»: спросить снова, но не на каждую сцену подряд
        const reloadHintState = () => { clearTimeout(reloadHintState.t); reloadHintState.t = setTimeout(loadHintState, 1500); };
        whenGameShown(loadHintState);
        // «Сцена рядом»: на карте, где есть сцена, которой человек ещё не видел, — тихая строка без названия сцены, один раз на
        // карту за вкладку (sessionStorage: перезапуск игры её не повторит). Не поверх реплики и не под «Скрыть»: ждём конца
        // разговора (до 30 с); ушёл с карты — уже не надо. По умолчанию выключена: нужна тому, кто хочет найти всё, —
        // включает сам в ⚙ «Подсказки»
        const NEAR_KEY = `rpgfix_near_${WHO ? `${WHO}/` : ''}${GAME_ID}`;
        let nearShown = new Set();
        try { nearShown = new Set((JSON.parse(sessionStorage.getItem(NEAR_KEY) || '[]') || []).map(Number)); } catch (e) { /* без хранилища — до перезагрузки */ }
        function nearScene(mapId, tries = 0) {
            if (gameSettings.get('sceneNear') !== true || !hintState.unseenMaps.has(mapId) || nearShown.has(mapId)) return;
            let away = true;
            let busy = true;
            try { away = $gameMap.mapId() !== mapId; busy = !onMapNow() || $gameMessage.isBusy() || hidden(); } catch (e) { return; }
            if (away) return;
            if (busy) { if (tries < 15) setTimeout(() => nearScene(mapId, tries + 1), 2000); return; }
            nearShown.add(mapId);
            try { sessionStorage.setItem(NEAR_KEY, JSON.stringify([...nearShown])); } catch (e) { /* до перезагрузки */ }
            gameNote(T.scene_near);
        }
        // Значки выбора: где стоит 102 — запоминаем, когда интерпретатор ставит выбор (setupChoices), считаем, когда окно выбора
        // открывается: вопрос уже на экране (и в переводе — тот, что запишет onChoice), его и ищем в прошлых ответах
        let badgeAt = null;   // { msg, list, index, where }
        // Где стоит выбор: «ce<N>» — в общем событии, «m<карта>e<событие>p<страница>» — на странице события карты (номер страницы с
        // нуля, как ev альбома галереи), '' — другое (бой, список плагина). Список — тот же объект, что в данных игры: и страница
        // события, и вызов общего события (117) отдают интерпретатору сам list
        const placeOf = (it) => {
            try {
                const list = it._list;
                const ces = typeof $dataCommonEvents !== 'undefined' && Array.isArray($dataCommonEvents) ? $dataCommonEvents : [];
                for (let i = 1; i < ces.length; i++) if (ces[i] && ces[i].list === list) return `ce${i}`;
                const ev = it._eventId > 0 && typeof $gameMap !== 'undefined' ? $gameMap.event(it._eventId) : null;
                if (ev && ev.page && ev.page() && ev.page().list === list) return `m${$gameMap.mapId()}e${it._eventId}p${ev._pageIndex}`;
            } catch (e) { /* не знаем где */ }
            return '';
        };
        const badgeLevel = () => { const v = gameSettings.get('choiceBadges'); return v === 'off' || v === 'all' ? v : 'danger'; };
        // Ответ, как его пишет «Путь»: подпись варианта у плагина выбора картинками служебная («Level_3|450|320» в Moss
        // Watch) — номером
        const answerOf = (text, n) => {
            const shown = plainText(text);
            return /^[^\s|]+(\|-?\d+)+$/.test(shown) && Number.isInteger(n) ? T.choice_n(n + 1) : short(shown, 60);
        };
        // Ключ вопроса для карты выборов (вкладка «Выборы»): место выбора и номер команды 102 — от языка не зависит. Где места
        // нет (бой, список плагина) — хеш текста вопроса и вариантов: смена перевода даст второй экземпляр вопроса, но не потерю
        const hashOf = (text) => { let h = 5381; for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0; return h.toString(36); };
        // Что ждёт за каждым вариантом, как ни настроены значки: по этому и закрепляем точку перед необратимым
        function choiceKindsNow() {
            if (!badgeAt || badgeAt.msg !== $gameMessage) return null;
            const head = badgeAt.list && badgeAt.list[badgeAt.index];
            const choices = $gameMessage.choices();
            const own = head && head.code === 102 && Array.isArray(head.parameters && head.parameters[0]) ? head.parameters[0] : null;
            // Плагин поменял список (спрятал вариант, склеил выборы подряд) — номера веток уже не те
            if (!own || own.length !== choices.length || own.some((c, i) => c !== choices[i])) return null;
            const question = short(labelNow() || choices.map(plainText).join(' / '), 70);
            const where = badgeAt.where || '';
            const kinds = choiceBadges(badgeAt.list, badgeAt.index, typeof $dataCommonEvents !== 'undefined' ? $dataCommonEvents : null, {
                sceneCes: hintState.sceneCes, isScene: (cmds) => sceneOf(cmds) !== null, mapId: $gameMap.mapId(),
                heartCes: hintState.heartCes, heart: (i) => !!where && hintState.heartChoices.has(`${where}:${badgeAt.index}:${i}`),
                seen: (i) => hintState.chosen.has(pairKey(question, answerOf(choices[i], i))),
            });
            return kinds.some(Boolean) ? kinds : null;
        }
        function badgesNow() {
            const level = badgeLevel();
            if (level === 'off') return null;
            const kinds = choiceKindsNow();
            if (!kinds) return null;
            const shown = kinds.map((k) => (badgeShown(k, level) ? k : null));
            return shown.some(Boolean) ? shown : null;
        }
        // Необратимо: ответ на Game Over — всегда; ответ «на титул» — только в сцене (иначе «Выйти на титул?» из любого меню
        // давало бы закреп). Слов-предупреждений в тексте не ищем: словарь на четыре языка и много ложных срабатываний
        const noReturn = (kinds, inScene) => !!kinds && (kinds.includes('over') || (!!inScene && kinds.includes('title')));
        function pinWanted() {
            const kinds = choiceKindsNow();
            return noReturn(kinds, !!kinds && kinds.includes('title') && (sceneOf(badgeAt.list) !== null || Date.now() - lastSceneAt < 3 * 60e3));
        }
        const badgeSize = (win) => Math.round((typeof win.lineHeight === 'function' ? win.lineHeight() : 36) * 0.66);
        // Значок — справа в строке варианта, золотом библиотеки (#c9a84c — --mk-gold: холсту переменные CSS не видны) по
        // тёмной подложке: так он читается на любой рамке окна игры
        function drawBadge(win, index) {
            const kind = win.__rpgBadges && win.__rpgBadges[index];
            const bmp = win.contents;
            const ctx = bmp && (bmp.context || bmp._context);
            if (!kind || !BADGE_PATH[kind] || !ctx || typeof Path2D === 'undefined') return;
            const rect = win.itemLineRect ? win.itemLineRect(index) : win.itemRectForText ? win.itemRectForText(index) : win.itemRect(index);
            const size = badgeSize(win);
            const path = new Path2D(BADGE_PATH[kind]);
            ctx.save();
            ctx.translate(rect.x + rect.width - size, rect.y + (rect.height - size) / 2);
            ctx.scale(size / 24, size / 24);
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.strokeStyle = 'rgba(8,7,6,0.7)';
            ctx.lineWidth = 4.5;
            ctx.stroke(path);
            ctx.strokeStyle = '#c9a84c';
            ctx.lineWidth = 2;
            ctx.stroke(path);
            if (BADGE_FILL[kind]) {
                ctx.fillStyle = '#c9a84c';
                ctx.fill(new Path2D(BADGE_FILL[kind]));
            }
            ctx.restore();
            // Холст правили мимо движка — сказать ему, что картинку окна пора обновить (MV — _setDirty, MZ — текстура)
            if (typeof bmp._setDirty === 'function') bmp._setDirty();
            else if (bmp._baseTexture && typeof bmp._baseTexture.update === 'function') bmp._baseTexture.update();
        }
        const choiceWindow = () => {
            try {
                const sc = SceneManager._scene;
                return sc._choiceListWindow || (sc._messageWindow && (sc._messageWindow._choiceWindow || sc._messageWindow._choiceListWindow)) || null;
            } catch (e) { return null; }
        };
        // Уровень сменили в «Подсказках», пока выбор на экране, — значки сразу, а не со следующего выбора
        function redrawBadges() {
            const w = choiceWindow();
            try {
                if (!w || !w.isOpen || !w.isOpen() || !$gameMessage.isChoice()) return;
                w.__rpgBadges = badgesNow();
                if (w.updatePlacement) w.updatePlacement();
                if (w.createContents) w.createContents();
                w.refresh();
            } catch (e) { /* перерисуется со следующим выбором */ }
        }
        // Проигрыш в бою (до «Игры окончена» шла сцена боя): сколько раз подряд на этом отряде врагов — в этой вкладке
        // (sessionStorage). Со второго раза плёнка предлагает облегчить бой; победа над этим отрядом счёт сбрасывает
        const OVER_KEY = `rpgfix_over_${WHO ? `${WHO}/` : ''}${GAME_ID}`;
        let overSeen = {};
        try { overSeen = JSON.parse(sessionStorage.getItem(OVER_KEY) || '{}') || {}; } catch (e) { overSeen = {}; }
        const keepOver = () => { try { sessionStorage.setItem(OVER_KEY, JSON.stringify(overSeen)); } catch (e) { /* до перезагрузки */ } };
        function lostTroop() {
            let troop = 0;
            try {
                const prev = SceneManager._previousClass;
                if (typeof Scene_Battle !== 'undefined' && prev && (prev === Scene_Battle || prev.prototype instanceof Scene_Battle)) troop = Number($gameTroop._troopId) || 0;
            } catch (e) { troop = 0; }
            if (!troop) return 0;
            overSeen[troop] = (Number(overSeen[troop]) || 0) + 1;
            keepOver();
            return overSeen[troop] >= 2 ? troop : 0;
        }
        // Ставим и после плагинов: они подменяют эти методы своими (как у пропуска текста)
        const hook = (owner, name, wrap) => {
            const orig = owner && owner[name];
            if (typeof orig !== 'function' || orig.__rpgRewind) return;
            owner[name] = wrap(orig);
            owner[name].__rpgRewind = true;
        };
        // Реплики: назад по одной, как в визуальных новеллах (Ren'Py). Снимки — в памяти этой вкладки, на сервер не уходят.
        // Снимок — на границе: прежняя реплика закрылась ($gameMessage.clear — его зовёт любое окно сообщений, и своё окно
        // плагина тоже), а следующая ещё не началась: вернулись — голос, картинки и звуки перед ней сыграют снова. Граница
        // годится, только если свежая (EDGE_MS): иначе реплика после прогулки по карте вернула бы на минуты назад. У первой
        // реплики события границы нет — снимок на ней самой, её начало вернёт rewindMessage. Не в бою (его в сейве нет) и не
        // чаще раза в 150 мс (пропуск листает десятки в секунду).
        // Последние LINES_MAX, не больше LINES_BYTES: в тяжёлых играх снимок — сотни КБ
        const LINES_MAX = 80;
        const LINES_BYTES = 24e6;
        const EDGE_MS = 15000;
        const whereNow = () => { try { const it = $gameMap._interpreter; return `${$gameMap.mapId()}:${it._eventId}:${it._list ? it._list.length : 0}`; } catch (e) { return ''; } };
        const lines = [];         // { id, kind: 'line', at, who, text, value, edge, size }
        let edge = null;          // { at, value } — снимок на границе, ждёт свою реплику
        let lineAt = 0;
        let restoringLine = false;
        let replay = false;       // вернулись к реплике — она покажется снова, второй раз её не записываем
        let noted = false;        // эта реплика уже записана: плагины окна (Ironhold Keep) начинают её не один раз
        // Пропуск (Ctrl, RT, кнопка «Пропуск») листает десятки реплик в секунду — их не записываем: снимки тормозили бы его
        const skipping = () => { try { return !!Input._currentState.rpgSkip || Input.isPressed('control'); } catch (e) { return false; } };
        const lineSnap = () => {
            if (!onMapNow() || skipping() || Date.now() - lineAt < 150) return null;
            lineAt = Date.now();
            try { return saveNow(); } catch (e) { return null; }
        };
        // Реплики прежнего состояния (загрузка слота, точки, новая игра) — прочь; первая реплика после — снова записывается
        const forgetLines = () => { lines.length = 0; edge = null; noted = false; replay = false; };
        const noteLine = () => {
            if (noted) return;
            noted = true;
            if (replay) { replay = false; edge = null; return; }
            if (skipping()) { edge = null; return; }
            const said = spokenNow();
            if (!said.text) return;
            // Граница — того же места: карта и событие те же (событие кончилось, потом перенос или другой NPC — уже не она)
            const fresh = edge && edge.value && Date.now() - edge.at < EDGE_MS && edge.where === whereNow();
            if (!fresh) lineAt = 0;   // своей границы нет — снимок на самой реплике, без паузы в 150 мс
            const value = fresh ? edge.value : lineSnap();
            const isEdge = !!fresh;
            edge = null;
            if (!value) return;
            lines.push({ id: `line-${newId()}`, kind: 'line', at: Date.now(), ...said, value, edge: isEdge, size: value.length * 2 });
            let bytes = lines.reduce((n, l) => n + l.size, 0);
            while (lines.length > LINES_MAX || (lines.length > 1 && bytes > LINES_BYTES)) bytes -= lines.shift().size;
        };
        const install = () => {
            for (const I of [typeof Input !== 'undefined' && Input, typeof TouchInput !== 'undefined' && TouchInput]) {
                if (I) hook(I, 'clear', (orig) => function () { inputWas = Math.max(inputWas, this.date || 0); return orig.apply(this, arguments); });
            }
            // Загрузка сейва своим меню игры — тоже «запомненное состояние» (stateAt, keptAt). Реплики до неё — из другого
            // состояния: назад по ним не вернуться (кроме возврата к реплике — он сам и загружает)
            if (typeof DataManager !== 'undefined') hook(DataManager, 'extractSaveContents', (orig) => function () {
                const r = orig.apply(this, arguments);
                stateAt = keptAt = Date.now();
                if (!restoringLine) forgetLines();
                try {
                    if (!$gameSystem._rpgLine) $gameSystem._rpgLine = LEGACY_LINE;
                    const line = $gameSystem._rpgLine;
                    // Своё меню игры, запуск со слота, момент из другого прохождения — разрыв; перемотка внутри прохождения — нет.
                    // «Продолжить» при каждом заходе разрыв тоже шлёт: лишний отбросит сервер (П3), он знает часы прохождения
                    if (!restoringLine && (!ownLoad || line !== knownLine)) startNote = { how: 'load' };
                    knownLine = line;
                } catch (e) { /* без номера */ }
                return r;
            });
            // Новая игра — тоже другое состояние: реплики прошлого прохождения туда не ведут
            if (typeof DataManager !== 'undefined') hook(DataManager, 'setupNewGame', (orig) => function () {
                forgetLines();
                const r = orig.apply(this, arguments);
                // Новое прохождение сразу, а не с первой точки: первые записи уже с ним. Запуск игры (boot) прохождением не считается,
                // пока не дойдёт до второй карты или 5 минут игры (П2, П13): карта титула при каждом запуске не плодит «Прохождение N»
                try {
                    $gameSystem._rpgLine = newId(); $gameSystem._rpgLast = ''; knownLine = $gameSystem._rpgLine;
                    startNote = { how: newGameAsked ? 'new' : 'boot' };
                } catch (e) { /* без игры */ }
                return r;
            });
            // Движок сам зовёт setupNewGame при каждом запуске, ещё до титула, поэтому «Новая игра» — это кнопка титула.
            // Свой титул плагина зовёт setupNewGame мимо неё — тогда это boot, номер даст сервер (П2)
            if (typeof Scene_Title !== 'undefined') hook(Scene_Title.prototype, 'commandNewGame', (orig) => function () {
                newGameAsked = true;
                try { return orig.apply(this, arguments); } finally { newGameAsked = false; }
            });
            if (typeof Window_Message !== 'undefined') {
                hook(Window_Message.prototype, 'startMessage', (orig) => function () {
                    const r = orig.apply(this, arguments);
                    try { noteLine(); } catch (e) { /* без реплики */ }
                    try { if (typeof $gameMessage !== 'undefined' && $gameMessage.allText) endingInText($gameMessage.allText()); } catch (e) { /* без концовки */ }
                    return r;
                });
            }
            // Только у того $gameMessage, что в игре: новый (загрузка сейва, createGameObjects) чистится ещё до того, как им станет
            if (typeof Game_Message !== 'undefined') hook(Game_Message.prototype, 'clear', (orig) => function () {
                const r = orig.apply(this, arguments);
                if (this === window.$gameMessage && !restoringLine) {
                    noted = false;
                    // Очистку зовут и дважды подряд — снятую только что границу не затираем пустой
                    const value = lineSnap();
                    if (value) edge = { at: Date.now(), value, where: whereNow() };
                    else if (!edge || Date.now() - edge.at > 1000) edge = null;
                }
                return r;
            });
            // Перед сценой: событие на карте только начинается — сейв в эту миллисекунду, загрузили — сцена с начала
            if (typeof Game_Interpreter !== 'undefined') hook(Game_Interpreter.prototype, 'setup', (orig) => function (list, eventId) {
                const r = orig.apply(this, arguments);
                try {
                    const label = typeof $gameMap !== 'undefined' && this === $gameMap._interpreter ? sceneOf(list) : null;
                    if (label !== null) {
                        const key = `${$gameMap.mapId()}:${eventId || 0}:${list.length}`;
                        sceneJournal(label, key, autoPoint('scene', label, key));
                    }
                } catch (e) { /* без точки */ }
                return r;
            });
            // Сцена в общем событии (событие на карте зовёт его одной командой) — перед вызовом: загрузили — вызов снова.
            // Только в цепочке события на карте: параллельные события идут сами по себе, их середина — не начало сцены
            const inMapChain = (it) => {
                for (let x = typeof $gameMap !== 'undefined' && $gameMap._interpreter; x; x = x._childInterpreter) if (x === it) return true;
                return false;
            };
            if (typeof Game_Interpreter !== 'undefined') hook(Game_Interpreter.prototype, 'command117', (orig) => function (params) {
                try {
                    if (!inMapChain(this)) return orig.apply(this, arguments);
                    const id = (params || this._params || [])[0];
                    const common = typeof $dataCommonEvents !== 'undefined' && $dataCommonEvents[id];
                    const label = common ? sceneOf(common.list) : null;
                    if (label !== null) sceneJournal(label, `ce:${id}`, autoPoint('scene', label, `ce:${id}`));
                } catch (e) { /* без точки */ }
                return orig.apply(this, arguments);
            });
            // Возврат на титул из события на карте: после трёх окон текста в этом же событии, или после одного, если сцена
            // началась меньше полутора минут назад. Только что была надпись концовки — это она же. Меню «На титул» от игры и
            // конец игры (Scene_Gameover) сюда не попадают: первое не из события, второе не через команду 354
            // Окна считаем те, что это событие показало на самом деле (command101): по списку команд считались бы и окна
            // из пропущенных веток, и «На титул» после трёх окон в обычном меню выхода выглядело бы концовкой
            if (typeof Game_Interpreter !== 'undefined') hook(Game_Interpreter.prototype, 'command101', (orig) => function () {
                try { this._rpgShown = (this._rpgShown || 0) + 1; } catch (e) { /* без счёта */ }
                return orig.apply(this, arguments);
            });
            if (typeof Game_Interpreter !== 'undefined') hook(Game_Interpreter.prototype, 'command354', (orig) => function () {
                try {
                    if (inMapChain(this) && Date.now() - endingAt > 3 * 60e3) {
                        const windows = this._rpgShown || 0;
                        if (windows >= 3 || (windows >= 1 && Date.now() - lastSceneAt < 90e3)) {
                            const here = snapshot();
                            endingFound(lastSceneAt && Date.now() - lastSceneAt < 10 * 60e3 && lastSceneLabel ? lastSceneLabel : here.map || '…', `title:${here.mapId}:${this.eventId ? this.eventId() : 0}`);
                        }
                    }
                } catch (e) { /* без записи */ }
                return orig.apply(this, arguments);
            });
            // Перед боем: состояние ещё до боя (BattleManager.setup зовут с карты, бой начнётся следом)
            if (typeof BattleManager !== 'undefined') hook(BattleManager, 'setup', (orig) => function (troopId) {
                try {
                    const troop = typeof $dataTroops !== 'undefined' && $dataTroops[troopId];
                    const names = troop ? [...new Set(troop.members.map((m) => $dataEnemies[m.enemyId] && plainText($dataEnemies[m.enemyId].name)).filter(Boolean))] : [];
                    const enemies = short(names.slice(0, 3).join(', '), 60);
                    battlePoint = { at: Date.now(), troop: Number(troopId) || 0, point: autoPoint('battle', enemies) };
                    journal({ kind: 'battle', label: enemies });
                } catch (e) { /* без точки */ }
                return orig.apply(this, arguments);
            });
            // Перед выбором: когда вопрос уже на экране — в кадре он и виден, а сейв, загруженный посреди сообщения,
            // покажет его снова (rewindMessage). Успели ответить раньше — точки нет: выбор уже сделан
            if (typeof Game_Interpreter !== 'undefined') hook(Game_Interpreter.prototype, 'setupChoices', (orig) => function () {
                // Значки выбора: сейчас интерпретатор ещё стоит на самой команде 102 — после orig он уйдёт дальше
                try { badgeAt = { msg: $gameMessage, list: this._list, index: this._index, where: placeOf(this) }; } catch (e) { badgeAt = null; }
                const here = badgeAt;
                const r = orig.apply(this, arguments);
                setTimeout(() => {
                    try {
                        if (!$gameMessage.isChoice()) return;
                        const question = short(labelNow() || $gameMessage.choices().map(plainText).join(' / '), 70);
                        // Сбой разбора выбора не должен отменять автоточку и вопрос на карту
                        let wanted = false;
                        try { wanted = pinWanted(); } catch (e) { wanted = false; }
                        // Карта выборов: ключ вопроса и все показанные варианты — тем же текстом, что запишет ответ (answerOf);
                        // не больше, чем примет сервер (20 вариантов по 80 знаков), иначе на длинном списке 413 и вопрос не запишется
                        const options = $gameMessage.choices().slice(0, 20).map((c, i) => answerOf(c, i).slice(0, 80));
                        const key = here && here.where ? `${here.where}:${here.index}` : `h${hashOf(`${question}\n${options.join('\n')}`)}`;
                        const snap = snapshot();
                        lastChoice = { at: Date.now(), point: autoPoint('choice', question, key, wanted), key };
                        if (wanted) lastChoice.point.then((id) => id && pinPoint(id));
                        // Ответ ждёт, пока сервер примет вопрос: иначе ответ мог бы прийти раньше и не попасть в счёт
                        if (JOURNAL) lastChoice.sent = lastChoice.point.then((id) => sendJson(jurl('/ask'), { key, label: question, options, map: snap.map, mapId: snap.mapId, ...(id ? { point: id } : {}) }));
                    } catch (e) { /* без точки */ }
                }, 450);
                return r;
            });
            // Ответ на выбор: в «Путь» и к точке «перед выбором». Вопрос ещё на экране — окно сообщения закроется следом
            if (typeof Game_Message !== 'undefined') hook(Game_Message.prototype, 'onChoice', (orig) => function (n) {
                try {
                    const choices = this._choices || [];
                    // Номер ответа не из списка (плагин выбора нумерует по-своему) — текст выделенного пункта в окне выбора
                    let text = Number.isInteger(n) && n >= 0 ? choices[n] : null;
                    if (text == null && !(Number.isInteger(n) && n < 0)) {
                        try {
                            const sc = SceneManager._scene;
                            const w = sc._choiceListWindow || (sc._messageWindow && (sc._messageWindow._choiceWindow || sc._messageWindow._choiceListWindow));
                            if (w && w.commandName && w.index() >= 0) text = w.commandName(w.index());
                        } catch (e) { text = null; }
                    }
                    // Отказ (отмена) — отметкой: слово подставит тот, кто покажет, на своём языке
                    const picked = text == null ? { cancel: true } : { answer: answerOf(text, n) };
                    const question = short(labelNow() || choices.map(plainText).join(' / '), 70);
                    // «Уже выбирали» — и в этой же вкладке, не дожидаясь сервера
                    if (picked.answer) hintState.chosen.add(pairKey(question, picked.answer));
                    badgeAt = null;
                    const fresh = lastChoice && Date.now() - lastChoice.at < 10 * 60e3 ? lastChoice : null;
                    const point = fresh ? fresh.point : NONE;
                    lastChoice = null;
                    const snap = snapshot();
                    // key и i — для карты выборов: сервер прибавляет счёт варианту
                    const where = fresh && Number.isInteger(n) && n >= 0 ? { key: fresh.key, i: n } : fresh ? { key: fresh.key } : {};
                    // Вопрос не принят за 6 с (сеть) — ответ всё равно уходит в «Путь», без счёта у варианта
                    Promise.all([point, fresh && fresh.sent ? Promise.race([fresh.sent, new Promise((done) => setTimeout(done, 6000))]) : null]).then(([id]) => {
                        if (id) sendJson(url(`/${encodeURIComponent(id)}/answer`), picked);
                        journal({ kind: 'choice', label: question, ...picked, ...where, ...(id ? { point: id } : {}) }, snap);
                    });
                } catch (e) { /* без записи */ }
                return orig.apply(this, arguments);
            });
            // Новая карта — когда она уже на экране: после затемнения перехода (иначе в кадре чёрный экран)
            if (typeof Scene_Map !== 'undefined') hook(Scene_Map.prototype, 'start', (orig) => function () {
                const r = orig.apply(this, arguments);
                const scene = this;
                let tries = 0;
                const check = () => {
                    try {
                        if (SceneManager._scene !== scene) return;
                        if ((!onMapNow() || $gameScreen.brightness() < 255) && ++tries < 12) { setTimeout(check, 500); return; }
                        const id = $gameMap.mapId();
                        // Разрыв «Пути» (новая игра, загрузка) — с местом, что уже на экране
                        const opened = startNote ? journal({ kind: 'start', how: startNote.how, label: mapName() }) : null;
                        startNote = null;
                        if (id === lastMapId || $gameScreen.brightness() < 255) return;
                        lastMapId = id;
                        autoPoint('map', mapName());
                        // Запись о карте — после ответа на разрыв, иначе она могла бы прийти первой и разрыв нарисовался бы под ней
                        const label = mapName();
                        const snap = snapshot();
                        (opened || Promise.resolve()).then(() => journal({ kind: 'map', label }, snap));
                        nearScene(id);
                    } catch (e) { /* без точки */ }
                };
                setTimeout(check, 1200);
                return r;
            });
            // Проиграли — сразу предлагаем перемотку. Сразу же и перехватываем клавиши: Enter по привычке, пока грузится
            // список, увёл бы на титул
            if (typeof Scene_Gameover !== 'undefined') hook(Scene_Gameover.prototype, 'start', (orig) => function () {
                const r = orig.apply(this, arguments);
                openRewind({ over: true, ease: lostTroop() });
                return r;
            });
            // Бой кончился — точка перед ним уже не «этот бой»
            if (typeof BattleManager !== 'undefined') hook(BattleManager, 'endBattle', (orig) => function () {
                battlePoint = null;
                return orig.apply(this, arguments);
            });
            if (typeof BattleManager !== 'undefined') hook(BattleManager, 'processVictory', (orig) => function () {
                try {
                    const troop = Number($gameTroop._troopId) || 0;
                    if (overSeen[troop]) { delete overSeen[troop]; keepOver(); }
                } catch (e) { /* без счёта */ }
                return orig.apply(this, arguments);
            });
            // «Что будет, если…»: значки считаем, когда окно выбора открывается (до orig: ширину окна оно берёт там же)
            if (typeof Window_ChoiceList !== 'undefined') {
                const W = Window_ChoiceList.prototype;
                hook(W, 'start', (orig) => function () {
                    try { this.__rpgBadges = badgesNow(); } catch (e) { this.__rpgBadges = null; }
                    return orig.apply(this, arguments);
                });
                // Место под значок — окно шире, только когда значки есть (шире экрана оно и так не станет: windowWidth).
                // Плагин, подменивший метод поверх нашего и зовущий его, дал бы вторую обёртку — прибавляем один раз
                hook(W, 'maxChoiceWidth', (orig) => function () {
                    if (this.__rpgBadgeW) return orig.apply(this, arguments);
                    this.__rpgBadgeW = true;
                    try {
                        const w = orig.apply(this, arguments);
                        return this.__rpgBadges ? w + badgeSize(this) + 8 : w;
                    } finally { this.__rpgBadgeW = false; }
                });
                hook(W, 'drawItem', (orig) => function (index) {
                    if (this.__rpgBadgeD) return orig.apply(this, arguments);
                    this.__rpgBadgeD = true;
                    try {
                        const r = orig.apply(this, arguments);
                        try { drawBadge(this, index); } catch (e) { /* без значка */ }
                        return r;
                    } finally { this.__rpgBadgeD = false; }
                });
            }
        };
        install();
        const installTimer = setInterval(install, 500);
        setTimeout(() => clearInterval(installTimer), 30000);

        // --- Плёнка перемотки: F9, пункт меню, экран «Игра окончена» ---
        const WHY_ICON = {
            scene: '<path d="M4 6h16v12H4z"/><path d="M10 9.5l4.5 2.5-4.5 2.5z"/>',
            battle: '<path d="M5 19L19 5M14 5h5v5M5 5l14 14M5 14v5h5"/>',
            choice: '<path d="M12 21v-6M12 15L6 9V4M12 15l6-6V4"/>',
            map: '<path d="M12 21s7-6.2 7-11.5a7 7 0 1 0-14 0C5 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
            timer: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
            back: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
            exit: '<path d="M14 4h5v16h-5"/><path d="M10 16l4-4-4-4M14 12H4"/>',
            pin: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3"/>',
            // «Перед читом»: волшебная палочка, как значок чит-меню в ⚙ (ICONS.wand)
            cheat: '<path d="M4 20L15 9"/><path d="M15 3v3M18.5 5.5l-2 2M21 9h-3M18.5 12.5l-2-2"/>',
        };
        // Звезда «оставленного момента» — значком, как причины точек (_rw_why), а не символом шрифта
        const STAR_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5l2.9 6.1 6.6.9-4.8 4.6 1.2 6.6L12 17.5l-5.9 3.2 1.2-6.6L2.5 9.5l6.6-.9z"/></svg>';
        function setStarred(el, text) { el.innerHTML = STAR_SVG; el.append(text); }
        let rewind = null;
        let rwItems = [];
        let rwAt = 0;
        let rwOver = false;
        let rwTouched = false;   // точку уже выбирал сам человек: только тогда касание карточки возвращает
        let rwFailed = false;    // точки не загрузились — это не «точек пока нет»
        let rwPicks = {};        // вкладка → что на ней выбрано, top — где стоял список реплик: ушли на соседнюю и вернулись — всё как было
        let rwEase = 0;   // отряд врагов, бой с которым можно облегчить (второй проигрыш на нём, lostTroop)
        function buildRewind() {
            const style = document.createElement('style');
            style.textContent = `
                /* Как окна библиотеки и меню ⚙ (setupUiLook): её шрифты, золото и скругления. Подложка сплошная: сквозь стекло проступал
                   текст самой игры.
                   Три раскладки: компьютер — кадр крупно, под ним подпись и кнопки, внизу лента; телефон стоя — кадр, подпись, лента
                   крупных карточек, кнопки под большим пальцем; телефон лёжа — кадр слева, справа подпись, кнопки и лента */
                #_rewind { position: fixed; inset: 0; z-index: 2147483640; display: none; flex-direction: column; background: var(--mk-bg-deep); color: var(--mk-text);
                    font: 400 14px/1.4 var(--mk-font); -webkit-user-select: none; user-select: none; }
                #_rewind * { box-sizing: border-box; }
                #_rewind svg { width: 15px; height: 15px; flex: 0 0 auto; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
                #_rewind ._rw_head { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 20px; padding: max(12px, env(safe-area-inset-top)) max(12px, env(safe-area-inset-right)) 0 max(32px, env(safe-area-inset-left)); }
                /* Заголовок и крестик — как у всех панелей поверх игры: 22 px и круг в 12 px от угла, на месте ⚙ */
                #_rewind ._rw_title { color: var(--mk-gold-light); font: 600 22px/1.1 var(--mk-font); }
                #_rewind ._rw_sub { max-width: 480px; color: var(--mk-text-dim); font-size: 13px; margin-top: 3px; }
                /* Ширины просит нисколько, а высотой в одну строку: не хватает места — последняя подсказка уходит за нижний край целиком, а
                   крестик остаётся в первой строке справа (раньше он падал на вторую, в левый угол) */
                #_rewind ._rw_keys { flex: 1 1 0; min-width: 0; height: 22px; overflow: hidden; display: flex; flex-wrap: wrap; justify-content: flex-end; color: var(--mk-text-dim); font-size: 13px; }
                #_rewind ._rw_x { margin-left: auto; align-self: flex-start; }
                #_rewind ._rw_x svg { width: 20px; height: 20px; }
                #_rewind ._rw_keys span { display: inline-flex; align-items: center; gap: 6px; margin-left: 14px; }
                /* Три вкладки — одной рамкой: выбранная залита лёгким золотом */
                #_rewind ._rw_tabs { display: inline-flex; border: 1px solid var(--mk-gold-line); border-radius: var(--mk-radius-sm); overflow: hidden; background: var(--mk-plate); }
                #_rewind ._rw_tab { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 38px; padding: 0 16px; border: 0; background: transparent; color: var(--mk-text-dim);
                    font: 600 14px var(--mk-font); white-space: nowrap; cursor: pointer; }
                #_rewind ._rw_tab + ._rw_tab { border-left: 1px solid var(--mk-gold-line); }
                #_rewind ._rw_tab ._rw_n { font-weight: 500; }
                #_rewind ._rw_tab._on { background: var(--mk-gold-fill); color: var(--mk-gold-light); }
                #_rewind ._rw_tab._on ._rw_n { color: var(--mk-gold); }
                #_rewind ._rw_body { flex: 1 1 0; min-height: 0; display: flex; flex-direction: column; padding: 0 max(32px, env(safe-area-inset-right)) 0 max(32px, env(safe-area-inset-left)); }
                /* Кадр целиком, 4:3: у RPG Maker внизу окно текста, и подпись поверх него не читалась — она под кадром */
                #_rewind ._rw_preview { flex: 1 1 0; min-height: 0; display: flex; justify-content: center; padding: 22px 0 0; }
                #_rewind ._rw_preview figure { position: relative; margin: 0; height: 100%; max-width: 100%; aspect-ratio: 4 / 3; border-radius: var(--mk-radius-lg); overflow: hidden; outline: 2px solid var(--mk-gold); background: #000; }
                #_rewind ._rw_preview img { display: block; width: 100%; height: 100%; object-fit: contain; }
                #_rewind ._rw_side { display: flex; flex-direction: column; flex: 0 0 auto; min-width: 0; }
                #_rewind ._rw_act { display: flex; align-items: center; justify-content: center; gap: 28px; padding-top: 16px; }
                #_rewind ._rw_cap { min-width: 0; }
                #_rewind ._rw_cap b, #_rewind ._rw_cap input { display: block; max-width: 100%; color: var(--mk-text); font: 600 16px/1.3 var(--mk-font); }
                #_rewind ._rw_cap small { display: block; margin-top: 3px; color: var(--mk-text-dim); font-size: 13px; }
                #_rewind ._rw_cap input { width: min(420px, 100%); min-height: 32px; padding: 0 8px; border: 0; border-bottom: 1px solid var(--mk-gold); border-radius: var(--mk-radius-xs) var(--mk-radius-xs) 0 0; background: var(--mk-bg-deep);
                    -webkit-user-select: text; user-select: text; outline: none; }
                #_rewind ._rw_bar { display: flex; gap: 10px; }
                /* Кнопки — как в библиотеке (.btn2): главная залита золотом, у второй подпись светлая, рамка тонкая; золотеет под мышью и пальцем */
                #_rewind ._rw_go, #_rewind ._rw_keep, #_rewind ._rw_ease, #_rewind ._rw_again { display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 44px; padding: 0 20px; border-radius: var(--mk-radius-sm); font: 600 14px var(--mk-font); white-space: nowrap; cursor: pointer; transition: background 0.2s, border-color 0.2s, color 0.2s; }
                #_rewind ._rw_go { border: 1px solid var(--mk-gold); background: var(--mk-gold); color: var(--mk-bg-deep); }
                #_rewind ._rw_go svg { fill: currentColor; stroke: none; }
                #_rewind ._rw_keep, #_rewind ._rw_ease, #_rewind ._rw_again { border: 1px solid var(--mk-line-chip); background: transparent; color: var(--mk-text); }
                @media (hover: hover) {
                    #_rewind ._rw_go:not(:disabled):hover { background: var(--mk-gold-light); border-color: var(--mk-gold-light); }
                    #_rewind ._rw_keep:not(:disabled):hover, #_rewind ._rw_ease:not(:disabled):hover, #_rewind ._rw_again:hover, #_rewind ._rw_tab:not(._on):hover { border-color: var(--mk-gold); color: var(--mk-gold-light); }
                }
                /* Нажатие пальцем — как наведение мышью (как в библиотеке, controls.css) */
                #_rewind ._rw_go:not(:disabled):active { background: var(--mk-gold-light); border-color: var(--mk-gold-light); }
                #_rewind ._rw_keep:not(:disabled):active, #_rewind ._rw_ease:not(:disabled):active, #_rewind ._rw_again:active, #_rewind ._rw_tab:not(._on):active { border-color: var(--mk-gold); color: var(--mk-gold-light); }
                #_rewind ._rw_go:disabled, #_rewind ._rw_keep:disabled, #_rewind ._rw_ease:disabled { opacity: 0.45; cursor: default; }
                /* Лента: старое слева, «сейчас» справа. Выбранный кадр в золотой рамке, остальные чуть темнее */
                #_rewind ._rw_strip { display: flex; align-items: flex-start; gap: 10px; overflow-x: auto; overscroll-behavior: contain; scroll-behavior: smooth; margin: 0 calc(-1 * max(32px, env(safe-area-inset-right))) 0 calc(-1 * max(32px, env(safe-area-inset-left)));
                    padding: 14px max(32px, env(safe-area-inset-right)) max(22px, env(safe-area-inset-bottom)) max(32px, env(safe-area-inset-left)); scrollbar-width: thin; }
                #_rewind ._rw_card { position: relative; flex: 0 0 124px; padding: 0; border: 0; background: transparent; color: inherit; text-align: left; cursor: pointer; font: inherit; min-width: 0; }
                #_rewind ._rw_card ._rw_pic { display: block; width: 100%; aspect-ratio: 4 / 3; border-radius: var(--mk-radius-xs); overflow: hidden; background: #000; }
                #_rewind ._rw_card img { display: block; width: 100%; height: 100%; object-fit: contain; filter: brightness(0.72); transition: filter 0.15s; }
                #_rewind ._rw_card._on ._rw_pic { outline: 2px solid var(--mk-gold); outline-offset: -2px; }
                #_rewind ._rw_card._on img { filter: none; }
                @media (hover: hover) { #_rewind ._rw_card:not(._on):hover img { filter: brightness(0.9); } }
                /* Под кадром: значок причины и имя, ниже — когда. Причина — только значком, а не меткой поверх картинки */
                #_rewind ._rw_text { display: grid; grid-template-columns: 22px minmax(0, 1fr); column-gap: 6px; align-items: center; padding-top: 6px; }
                #_rewind ._rw_why { display: flex; align-items: center; justify-content: center; width: 22px; height: 22px; border-radius: var(--mk-radius-xs); background: var(--mk-bg-card); color: var(--mk-gold-light); }
                #_rewind ._rw_why svg { width: 14px; height: 14px; }
                #_rewind ._rw_label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; }
                #_rewind ._rw_card._on ._rw_label { color: var(--mk-gold-light); }
                #_rewind ._rw_when { grid-column: 2; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--mk-text-dim); font-size: 12px; margin-top: 1px; }
                #_rewind ._rw_now, #_rewind ._rw_day { flex: 0 0 auto; align-self: stretch; display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 0 2px; font: 600 12px var(--mk-font); white-space: nowrap; }
                #_rewind ._rw_now { color: var(--mk-gold); }
                #_rewind ._rw_day { color: var(--mk-text-dim); }
                #_rewind ._rw_now i, #_rewind ._rw_day i { flex: 1; width: 1px; background: var(--mk-gold-line); }
                #_rewind ._rw_now i { width: 2px; background: var(--mk-gold); }
                #_rewind ._rw_empty { padding: 4px 0 18px; color: var(--mk-text); }
                #_rewind ._rw_again { display: flex; margin-top: 12px; }
                @media (prefers-reduced-motion: reduce) { #_rewind ._rw_card img { transition: none; } #_rewind ._rw_strip { scroll-behavior: auto; } }
                /* На телефоне клавиш нет — подсказка о них не нужна. Стоя шапка доходит до верха экрана, а там сквозь окно видны ⌨ и ⚙
                   (88 px от правого края): текст до них не доходит. Отступ — у текста, не у шапки: крестик остаётся у края */
                @media (hover: none) { #_rewind ._rw_keys { display: none; } }
                @media (hover: none) { #_rewind ._rw_head > div:first-child { padding-right: 38px; } }
                /* Узкий экран и телефон стоя: вкладки на всю ширину второй строкой, кнопки внизу под большим пальцем, лента крупных карточек */
                @media (orientation: portrait) {
                    #_rewind ._rw_head { padding: max(12px, env(safe-area-inset-top)) max(16px, env(safe-area-inset-right)) 0 max(16px, env(safe-area-inset-left)); }
                    /* Вкладки второй строкой держат край кнопок (16 px), крестик — свой угол */
                    #_rewind ._rw_x { margin-right: -4px; }
                    /* Текст сжимается и переносится сам: длинный подзаголовок сбрасывал крестик на отдельную строку */
                    #_rewind ._rw_head > div:first-child { flex: 1 1 0; min-width: 0; }
                    #_rewind ._rw_keys { display: none; }
                    #_rewind ._rw_tabs { order: 3; display: flex; flex: 1 0 100%; }
                    /* Вкладок до четырёх («Реплики» — пока они есть): подписи переносятся на вторую строку, а не уходят за край */
                    #_rewind ._rw_tab { flex: 1 1 auto; min-width: 0; min-height: 44px; padding: 2px 6px; font-size: 13px; white-space: normal; text-align: center; line-height: 1.15; }
                    #_rewind ._rw_body { padding: 0 max(16px, env(safe-area-inset-right)) 0 max(16px, env(safe-area-inset-left)); }
                    /* Кадр во всю ширину, а на невысоком экране (и с «Облегчить») меньше: сначала место карточкам целиком, с именем и временем */
                    #_rewind ._rw_preview { flex: 999 1 0; min-height: 104px; max-height: calc((100vw - 32px) * 0.75 + 14px); padding-top: 14px; }
                    #_rewind ._rw_side { flex: 1 1 auto; min-height: 0; }
                    #_rewind ._rw_act { display: contents; }
                    #_rewind ._rw_cap { order: 1; padding-top: 12px; }
                    #_rewind ._rw_strip { order: 2; margin-left: calc(-1 * max(16px, env(safe-area-inset-left))); margin-right: calc(-1 * max(16px, env(safe-area-inset-right))); padding: 14px max(16px, env(safe-area-inset-right)) 0 max(16px, env(safe-area-inset-left)); }
                    #_rewind ._rw_card { flex-basis: 176px; }
                    #_rewind ._rw_text { grid-template-columns: 28px minmax(0, 1fr); }
                    #_rewind ._rw_why { width: 28px; height: 28px; }
                    #_rewind ._rw_label { font-size: 15px; }
                    #_rewind ._rw_when { font-size: 13px; }
                    #_rewind ._rw_bar { order: 3; flex-wrap: wrap; margin-top: auto; padding: 12px 0 max(24px, env(safe-area-inset-bottom)); }
                    /* «Облегчить» — своей строкой над «Играть отсюда»: та остаётся на прежнем месте под большим пальцем. В одну строку три
                       кнопки не входили, и эта уезжала за край экрана */
                    #_rewind ._rw_ease { flex: 1 0 100%; order: -1; }
                    #_rewind ._rw_go, #_rewind ._rw_keep, #_rewind ._rw_ease { min-height: 52px; font-size: 16px; }
                    #_rewind ._rw_go { flex: 1; }
                }
                /* На 360 «Von hier spielen» и «Beschriften» в одну строку входят только с узкими полями */
                @media (orientation: portrait) and (max-width: 374px) { #_rewind ._rw_go, #_rewind ._rw_keep { padding: 0 12px; } }
                /* Телефон лёжа: заголовок и вкладки в одну строку, кадр слева на всю высоту, справа подпись, кнопки и лента */
                @media (orientation: landscape) and (max-height: 520px) {
                    #_rewind ._rw_head { flex-wrap: nowrap; gap: 14px; padding-left: max(16px, env(safe-area-inset-left)); }
                    #_rewind ._rw_head > div:first-child { margin-right: 0; }
                    /* Длинный подзаголовок после проигрыша сжимал вкладку «Мои» в полоску */
                    #_rewind ._rw_tabs { flex-shrink: 0; }
                    #_rewind ._rw_tab { padding: 0 12px; min-height: 44px; }
                    #_rewind ._rw_body { flex-direction: row; gap: 16px; padding: 10px max(16px, env(safe-area-inset-right)) 12px max(16px, env(safe-area-inset-left)); }
                    #_rewind ._rw_preview { flex: 0 0 auto; padding: 0; }
                    #_rewind ._rw_preview figure { height: 100%; width: auto; }
                    #_rewind ._rw_side { flex: 1 1 0; }
                    #_rewind ._rw_act { display: contents; }
                    #_rewind ._rw_cap { order: 1; }
                    #_rewind ._rw_bar { order: 2; flex-wrap: wrap; margin-top: 12px; }
                    #_rewind ._rw_ease { flex: 1 0 100%; }
                    #_rewind ._rw_strip { order: 3; margin: auto 0 0; padding: 10px 0 0; }
                    #_rewind ._rw_card { flex-basis: 84px; }
                    #_rewind ._rw_text { padding-top: 4px; }
                    /* Узкие карточки: значок причины и «когда» в две строки, имя — в подписи выбранной точки слева */
                    #_rewind ._rw_label { display: none; }
                    #_rewind ._rw_when { grid-column: 2; white-space: normal; line-height: 1.2; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; }
                    /* Прошлый ответ занял бы обе строки вместо времени; целиком он есть в подписи рядом с кадром */
                    #_rewind ._rw_ans { display: none; }
                    #_rewind ._rw_go { flex: 1; }
                }
                /* Узкий телефон лёжа: четыре вкладки по-немецки уводили крестик за край. Отступ заголовка тут лишний (⌨ и ⚙ не под ним);
                   подзаголовок уступает место вкладкам, а не хватило и так — у вкладок уже поля (на 568 px — 6) и подписи в две строки */
                @media (orientation: landscape) and (max-height: 520px) and (max-width: 740px) {
                    #_rewind ._rw_head > div:first-child { flex: 1 1 0; min-width: min-content; max-width: max-content; padding-right: 0; }
                    #_rewind ._rw_tabs { flex-shrink: 1; }
                    #_rewind ._rw_tab { padding: 0 clamp(6px, calc(4vw - 17px), 12px); white-space: normal; line-height: 1.15; }
                }
                /* «Реплики» — разговор списком, как журнал в новеллах: имя и вся реплика, свежие внизу, коротко — растёт снизу. Черта
                   под шапкой — во всю ширину: срезанная прокруткой строка уходит под неё. Прокрутка тоже во всю ширину: колесо и тачпад
                   листают, где бы ни стояла мышь */
                #_rewind._talk { --half: 388px; }
                #_rewind._noname { --half: 310px; }
                #_rewind._talk ._rw_cap { display: none; }
                #_rewind._talk ._rw_body { padding: 0; }
                #_rewind._talk ._rw_side { flex: 1 1 0; min-height: 0; margin-top: 20px; border-top: 1px solid var(--mk-hair); }
                #_rewind._talk ._rw_strip { order: -1; flex: 1 1 0; min-width: 0; min-height: 0; flex-direction: column; align-items: stretch; gap: 0; overflow-x: hidden; overflow-y: auto; scroll-behavior: auto;
                    margin: 0; padding: 0 max(32px, calc(50vw - var(--half))); }
                #_rewind._talk ._rw_strip > :first-child { margin-top: auto; }
                #_rewind._talk ._rw_act { padding-bottom: 24px; }
                #_rewind._talk ._rw_card { flex: 0 0 auto; min-height: 44px; padding: 10px 16px 10px 14px; border-left: 2px solid transparent; }
                #_rewind._talk ._rw_card._on { background: var(--mk-gold-fill); border-left-color: var(--mk-gold); }
                @media (hover: hover) { #_rewind._talk ._rw_card:not(._on):hover { background: var(--mk-gold-wash); } }
                /* Имя — у каждой реплики: без него слова рассказчика читались как продолжение чужих. На широком экране — столбцом слева */
                #_rewind ._rw_line { display: grid; grid-template-columns: 132px minmax(0, 1fr); column-gap: 20px; overflow-wrap: break-word; }
                #_rewind ._rw_who { padding-top: 3px; color: var(--mk-text-dim); font: 600 14px/18px var(--mk-font); text-align: right; }
                #_rewind ._rw_say { grid-column: 2; font-size: 17px; line-height: 24px; }
                #_rewind ._rw_card._on ._rw_say { color: var(--mk-gold-light); }
                #_rewind._talk ._rw_now { flex-direction: row; gap: 10px; padding: 8px 16px 8px 168px; }
                #_rewind._talk ._rw_now i { width: auto; height: 1px; background: var(--mk-gold-line); }
                #_rewind._noname ._rw_line { display: block; }
                #_rewind._talk._noname ._rw_now { padding-left: 16px; }
                @media (orientation: portrait) {
                    #_rewind._talk ._rw_side { margin-top: 12px; }
                    #_rewind._talk ._rw_strip { padding: 0; }
                    #_rewind._talk ._rw_bar { padding-left: max(16px, env(safe-area-inset-left)); padding-right: max(16px, env(safe-area-inset-right)); }
                    #_rewind ._rw_line { display: block; }
                    #_rewind ._rw_who { display: block; margin-bottom: 1px; padding: 0; font: 600 13px/1.35 var(--mk-font); text-align: left; }
                    #_rewind ._rw_say { font-size: 16px; line-height: 1.35; }
                    #_rewind._talk ._rw_now { padding-left: 16px; }
                }
                /* Лёжа список — слева на всю высоту, «Играть отсюда» — в правом нижнем углу, под большим пальцем */
                @media (orientation: landscape) and (max-height: 520px) {
                    #_rewind._talk ._rw_body { padding-bottom: 12px; }
                    #_rewind._talk ._rw_side { flex-direction: row; margin-top: 6px; }
                    #_rewind._talk ._rw_strip { padding: 0 0 0 calc(max(16px, env(safe-area-inset-left)) - 16px); }
                    #_rewind._talk ._rw_bar { flex-direction: column; flex-wrap: nowrap; justify-content: flex-end; margin: 0; padding: 0 max(16px, env(safe-area-inset-right)) 0 16px; }
                    #_rewind._talk ._rw_go, #_rewind._talk ._rw_ease { flex: 0 0 auto; min-width: 200px; }
                    #_rewind._talk ._rw_ease { order: -1; }
                    #_rewind._talk ._rw_card { padding-top: 11px; padding-bottom: 11px; }
                    #_rewind ._rw_line { grid-template-columns: 92px minmax(0, 1fr); column-gap: 14px; }
                    #_rewind ._rw_who { font-size: 13px; line-height: 16px; text-align: left; }
                    #_rewind ._rw_say { font-size: 16px; line-height: 22px; }
                    #_rewind._talk ._rw_now { padding-left: 122px; }
                }
            `;
            document.head.appendChild(style);
            rewind = document.createElement('div');
            rewind.id = '_rewind';
            rewind.setAttribute('role', 'dialog');
            rewind.setAttribute('aria-modal', 'true');
            rewind.innerHTML = `<div class="_rw_head"><div><div class="_rw_title"></div><div class="_rw_sub"></div></div><div class="_rw_tabs" role="group"></div><div class="_rw_keys"></div><button type="button" class="_rw_x _mk_x">${icon('close')}</button></div>
                <div class="_rw_body"><div class="_rw_preview" aria-hidden="true"><figure><img alt=""></figure></div>
                <div class="_rw_side"><div class="_rw_act"><div class="_rw_cap"><b></b><small></small></div><div class="_rw_bar"><button type="button" class="_rw_go">${icon('play')}<span></span></button><button type="button" class="_rw_keep"></button><button type="button" class="_rw_ease"></button></div></div>
                <div class="_rw_strip" role="listbox"></div></div></div>`;
            rewind.querySelector('._rw_x').setAttribute('aria-label', T.close);
            rewind.querySelector('._rw_go span').textContent = T.rewind_go;
            rewind.querySelector('._rw_x').addEventListener('click', closeRewind);
            rewind.querySelector('._rw_go').addEventListener('click', jump);
            // Кадр не загрузился — без крупного кадра, а не со значком битой картинки
            rewind.querySelector('._rw_preview img').addEventListener('error', () => { rewind.querySelector('._rw_preview').style.visibility = 'hidden'; });
            rewind.querySelector('._rw_keep').addEventListener('click', () => (rwGroup === 'own' ? signStart() : keep()));
            const ease = rewind.querySelector('._rw_ease');
            ease.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${WHY_ICON.battle}</svg>`;
            ease.append(T.ease);
            ease.style.display = 'none';
            ease.addEventListener('click', easeBattle);
            // Касания и щелчки — плёнке, не игре: иначе «Игра окончена» ушла бы на титул от первого же касания
            for (const type of ['mousedown', 'mouseup', 'mousemove', 'touchstart', 'touchmove', 'touchend', 'pointerdown', 'pointerup', 'pointermove', 'wheel', 'click', 'contextmenu']) {
                rewind.addEventListener(type, (e) => e.stopPropagation(), { passive: true });
            }
            document.body.appendChild(rewind);
            // Повернули телефон — строки и карточки другой величины, и выбранная оказывалась за краем: «Играть отсюда» вела в то, чего не
            // видно. Только прокрутка, без select: тот закрыл бы поле подписи, когда всплывает клавиатура
            window.addEventListener('resize', () => { const c = rewindShown() && rewind.querySelector('._rw_card._on'); if (c) c.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'instant' }); });
            // Клавиши, пока открыта, — ей (раньше игры): стрелки, Enter, Esc, S; браузерные (F5, F11, с Ctrl) — дальше. В поле подписи —
            // буквы. Лента идёт вбок: ← → — по точкам, ↑ ↓ — по вкладкам; «Реплики» — списком сверху вниз, там наоборот
            window.addEventListener('keydown', (e) => {
                if (!rewind || rewind.style.display === 'none') return;
                // H — «Скрыть» (setupPanic) и при открытой плёнке; под тёмным экраном она клавиш не берёт
                if (hidden() || e.code === 'KeyH') return;
                if (e.ctrlKey || e.metaKey || (/^F\d+$/.test(e.key) && e.key !== 'F9')) return;
                if (e.target && e.target.closest && e.target.closest('input')) return;
                e.preventDefault();
                e.stopImmediatePropagation();
                const step = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[e.key];
                const along = step && (e.key === 'ArrowUp' || e.key === 'ArrowDown') === (rwGroup === 'lines');
                if (e.repeat && !along) return;
                if (along) pickBy(step);
                else if (step) stepGroup(step);
                else if (e.key === 'Enter' || e.key === ' ' || e.key === 'z' || e.key === 'Z') jump();
                else if ((e.key === 's' || e.key === 'S') && rwGroup !== 'own') keep();
                else if (e.key === 'Escape' || e.key === 'x' || e.key === 'X' || e.key === 'F9') closeRewind();
            }, true);
            window.addEventListener('keyup', (e) => {
                if (rewind && rewind.style.display !== 'none' && !hidden() && e.code !== 'KeyH' && !e.ctrlKey && !e.metaKey && !/^F\d+$/.test(e.key)
                    && !(e.target && e.target.closest && e.target.closest('input'))) e.stopImmediatePropagation();
            }, true);
        }
        // Клавиши в шапке — по вкладке: «S оставить» только там, где точку можно оставить (во «Моих» она уже своя, реплику не оставить)
        function renderKeys() {
            const box = rewind.querySelector('._rw_keys');
            box.innerHTML = '';
            for (const [key, what, only] of T.rewind_keys) {
                if (only === 'keep' && (rwGroup === 'own' || rwGroup === 'lines')) continue;
                const item = document.createElement('span');
                const kbd = document.createElement('kbd');
                kbd.className = '_mk_key';
                kbd.textContent = key === '← →' && rwGroup === 'lines' ? '↑ ↓' : key;
                item.append(kbd, what);
                box.appendChild(item);
            }
        }
        // Выбирает человек (стрелки, колесо, ⌫ держат) — на соседнюю
        const pickBy = (d) => { rwTouched = true; select(rwAt + d); };
        // first — плёнка только что нарисована (открыли, сменили вкладку, «Оставить»): сразу у выбранной, без проезда через всю ленту
        function select(i, { first = false } = {}) {
            if (!rwItems.length) return;
            rwAt = Math.max(0, Math.min(rwItems.length - 1, i));
            const cards = rewind.querySelectorAll('._rw_card');
            cards.forEach((c, k) => { c.classList.toggle('_on', k === rwAt); c.setAttribute('aria-selected', String(k === rwAt)); });
            // Крупно — куда вернёмся: кадр, что это и где/когда. Обещания «вернётесь сюда» нет: кнопка и так говорит «Играть отсюда»
            const m = rwItems[rwAt];
            rwPicks[rwGroup] = m.id;
            const preview = rewind.querySelector('._rw_preview');
            preview.style.visibility = '';
            preview.style.display = m.thumb ? '' : 'none';
            if (m.thumb) preview.querySelector('img').src = url(`/${encodeURIComponent(m.id)}/thumb`);
            // Прокрутка — после показа кадра: лёжа он стоит слева в том же ряду и сужает ленту, а прокрутка по широкой ленте
            // уводила выбранную карточку и «сейчас» за край
            const at = rwAt;
            requestAnimationFrame(() => { const c = rewind.querySelectorAll('._rw_card')[at]; if (c && at === rwAt) c.scrollIntoView({ block: 'nearest', inline: 'center', ...(first ? { behavior: 'instant' } : {}) }); });
            const title = cardTitle(m);
            const cap = rewind.querySelector('._rw_cap');
            // Шло поле подписи — выбрали другую точку: без записи, как Esc
            if (cap.querySelector('input')) { const b = document.createElement('b'); cap.querySelector('input').replaceWith(b); }
            cap.querySelector('b').textContent = title;
            cap.querySelector('small').textContent = [m.map && !title.includes(m.map) ? m.map : '', ago(m.at), m.answer || m.cancel ? T.rewind_answer(m.cancel ? T.choice_cancel : m.answer) : ''].filter(Boolean).join(', ');
            const own = m.kind !== 'auto' && m.kind !== 'line';
            // Закреплённую точку не оставить и не убрать: она и так не сотрётся
            const pinned = !own && !!m.pin;
            const keepBtn = rewind.querySelector('._rw_keep');
            keepBtn.style.display = m.kind === 'line' ? 'none' : '';
            if (rwGroup === 'own') {
                // Свой момент: «Оставить» ни к чему — вместо него подпись
                keepBtn.disabled = false;
                keepBtn.innerHTML = icon('pencil');
                keepBtn.append(T.moment_sign);
            } else {
                keepBtn.disabled = own || pinned;
                setStarred(keepBtn, pinned ? T.rewind_pinned : own ? T.rewind_kept : T.rewind_keep);
            }
        }
        function cardTitle(m) {
            if (m.kind !== 'auto') return m.label || m.map || '—';
            if (m.pin) return `${T.why_pin}${m.label ? `: ${m.label}` : ''}`;
            if (m.why === 'scene') return m.label ? `${T.why_scene}: ${m.label}` : T.why_scene;
            if (m.why === 'battle') return m.label ? `${T.why_battle}: ${m.label}` : T.why_battle;
            if (m.why === 'choice') return m.label ? `${T.why_choice}: ${m.label}` : T.why_choice;
            if (m.why === 'map') return `${T.why_map}${m.map || m.label ? `: ${m.map || m.label}` : ''}`;
            if (m.why === 'back') return `${T.why_back}${m.label ? `: ${m.label}` : ''}`;
            if (m.why === 'exit') return `${T.why_exit}${m.label ? `: ${m.label}` : ''}`;
            // «До открытия сцен», «До облегчения»: подпись сама говорит, что это
            if (m.why === 'cheat') return m.label || T.why_cheat;
            return m.label || m.map || '—';
        }
        // Подпись карточки. Причина уже значком (_rw_why) — здесь только имя: «Слизень», а не «Перед боем: Слизень».
        // Имени нет — карта, нет и её — причина словами. На крупном кадре значка нет: там cardTitle целиком
        function cardName(m) {
            if (m.kind !== 'auto') return cardTitle(m);
            return (m.why === 'map' ? m.map || m.label : m.label) || m.map || cardTitle(m);
        }
        // Вкладки плёнки. «Это прохождение» — путь к нынешнему состоянию (точки, от которых оно пошло) и «До перемотки», «Где вышли»,
        // «Перед читом» этого прохождения; свои моменты на пути — тоже здесь. «Мои» — все свои моменты, и с других веток: их сохранил
        // сам человек. «Другие прохождения» — всё остальное: другая игра с начала, другое устройство, ветка, от которой перемотали,
        // точки до этой версии. Причина точки — значком на карточке. ↑ ↓ (на «Репликах» ← →) — соседняя вкладка
        const GROUPS = ['lines', 'run', 'own', 'other'];
        let rwAll = [];
        let rwRun = new Set();
        let rwLine = '';
        let rwGroup = 'run';
        const inGroup = (m, g) => (g === 'own' ? m.kind !== 'auto' && m.kind !== 'line' : rewindTab(m, rwRun, rwLine) === g);
        function renderTabs() {
            const tabs = rewind.querySelector('._rw_tabs');
            tabs.innerHTML = '';
            const present = presentGroups();
            if (!showTabs(present)) { tabs.style.display = 'none'; renderKeys(); return; }
            tabs.style.display = '';
            const narrow = !!(window.matchMedia && matchMedia('(max-width: 760px), (max-height: 520px)').matches);
            for (const g of present) {
                const n = rwAll.filter((m) => inGroup(m, g)).length;
                const tab = document.createElement('button');
                tab.type = 'button';
                tab.className = `_rw_tab${g === rwGroup ? ' _on' : ''}`;
                tab.setAttribute('aria-pressed', String(g === rwGroup));
                if (g === 'own') tab.innerHTML = icon('star');
                const num = document.createElement('span');
                num.className = '_rw_n';
                num.textContent = String(n);
                tab.append((narrow && T.rewind_group_short[g]) || T.rewind_group[g], ' ', num);
                tab.addEventListener('click', () => { rwTouched = true; setGroup(g); });
                tabs.appendChild(tab);
            }
            renderKeys();
        }
        // Вкладки, у которых есть точки. Кнопок нет, когда выбирать не из чего: одно прохождение и ничего больше
        const presentGroups = () => GROUPS.filter((g) => rwAll.some((m) => inGroup(m, g)));
        const showTabs = (present) => present.length >= 2;
        // Своё прохождение, иначе — что есть (одни реплики в памяти: точек на сервере ещё нет)
        const firstGroup = () => { const p = presentGroups(); return p.includes('run') ? 'run' : p.includes('other') ? 'other' : p[0] || 'run'; };
        function setGroup(g) {
            const present = presentGroups();
            if (rwGroup === 'lines') rwPicks.top = rewind.querySelector('._rw_strip').scrollTop;
            rwGroup = showTabs(present) && present.includes(g) ? g : firstGroup();
            renderTabs();
            renderStrip();
            const was = rwItems.findIndex((m) => m.id === rwPicks[rwGroup]);
            select(was < 0 ? rwItems.length - 1 : was, { first: true });
        }
        function stepGroup(d) {
            const present = presentGroups();
            if (!showTabs(present)) return;
            const at = present.indexOf(rwGroup);
            rwTouched = true;
            setGroup(present[(at + d + present.length) % present.length]);
        }
        // День над группой точек во «Моих»: «Сегодня», «Вчера», дальше — число. Свои моменты копятся месяцами — по дням их находят
        const dayName = (at) => {
            const d = new Date(at), now = new Date();
            const key = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
            const diff = Math.round((key(now) - key(d)) / 86400000);
            if (diff === 0) return T.day_today;
            if (diff === 1) return T.day_yesterday;
            try { return d.toLocaleDateString(lang, { day: 'numeric', month: 'short' }); } catch (e) { return ''; }
        };
        function renderStrip() {
            const strip = rewind.querySelector('._rw_strip');
            strip.innerHTML = '';
            rwItems = rwAll.filter((m) => inGroup(m, rwGroup));
            const talk = rwGroup === 'lines';
            rewind.classList.toggle('_talk', talk);
            // Имён в игре нет — нет и пустого столбца под них
            rewind.classList.toggle('_noname', talk && !rwItems.some((m) => m.who));
            rewind.querySelector('._rw_act').style.display = rwItems.length ? '' : 'none';
            if (!rwItems.length) {
                const empty = document.createElement('div');
                empty.className = '_rw_empty';
                empty.textContent = rwFailed ? T.rewind_failed : T.rewind_empty;
                if (rwFailed) {
                    const again = document.createElement('button');
                    again.type = 'button';
                    again.className = '_rw_again';
                    again.textContent = T.rewind_again;
                    again.addEventListener('click', () => openRewind({ over: rwOver, ease: rwEase }));
                    empty.appendChild(again);
                }
                strip.appendChild(empty);
                rewind.querySelector('._rw_preview').style.display = 'none';
            }
            let day = '';
            rwItems.forEach((m, k) => {
                if (rwGroup === 'own') {
                    const name = dayName(m.at);
                    if (name !== day) {
                        day = name;
                        const sep = document.createElement('div');
                        sep.className = '_rw_day';
                        sep.innerHTML = '<span></span><i></i>';
                        sep.firstChild.textContent = name;
                        strip.appendChild(sep);
                    }
                }
                const card = document.createElement('button');
                card.type = 'button';
                card.className = '_rw_card';
                card.setAttribute('role', 'option');
                // Касание выбирает, второе по той же — возвращает: случайно задев плёнку, игру не потерять. Самую новую при открытии
                // выбрали мы, а не человек, — первое касание по ней тоже только выбирает
                card.addEventListener('click', () => { if (rwAt === k && rwTouched) jump(); else { rwTouched = true; select(k); } });
                strip.appendChild(card);
                if (m.kind === 'line') {
                    const line = document.createElement('span');
                    line.className = '_rw_line';
                    for (const [cls, words] of [['_rw_who', m.who], ['_rw_say', m.text]]) {
                        if (!words) continue;
                        const part = document.createElement('span');
                        part.className = cls;
                        part.textContent = words;
                        line.appendChild(part);
                    }
                    card.appendChild(line);
                    return;
                }
                const pic = document.createElement('span');
                pic.className = '_rw_pic';
                if (m.thumb) {
                    const img = document.createElement('img');
                    img.src = url(`/${encodeURIComponent(m.id)}/thumb`);
                    img.alt = '';
                    img.loading = 'lazy';
                    pic.appendChild(img);
                }
                card.appendChild(pic);
                const text = document.createElement('div');
                text.className = '_rw_text';
                // Значок: причина точки, у своего момента — звезда
                const whyKey = m.pin && m.kind === 'auto' ? 'pin' : WHY_ICON[m.why] ? m.why : 'timer';
                const why = document.createElement('span');
                why.className = '_rw_why';
                if (m.kind === 'auto') why.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${WHY_ICON[whyKey]}</svg>`;
                else why.innerHTML = STAR_SVG;
                text.appendChild(why);
                const label = document.createElement('div');
                label.className = '_rw_label';
                const name = cardName(m);
                label.textContent = name;
                const at = document.createElement('div');
                at.className = '_rw_when';
                at.textContent = [ago(m.at), m.map && !name.includes(m.map) ? m.map : ''].filter(Boolean).join(', ');
                if (m.answer || m.cancel) {
                    const was = document.createElement('span');
                    was.className = '_rw_ans';
                    was.textContent = `${T.rewind_answer(m.cancel ? T.choice_cancel : m.answer)}, `;
                    at.prepend(was);
                }
                text.append(label, at);
                card.appendChild(text);
            });
            if (rwItems.length) {
                const now = document.createElement('div');
                now.className = '_rw_now';
                now.innerHTML = '<span></span><i></i>';
                now.firstChild.textContent = T.rewind_now;
                strip.appendChild(now);
            }
            // Разговор — сразу у свежих: иначе прошлая реплика вставала к нижнему краю, а последняя и «сейчас» — под ним. Вернулись с
            // соседней вкладки — там, где читали
            if (talk) strip.scrollTop = rwPicks.top ?? strip.scrollHeight;
            rewind.querySelector('._rw_go').disabled = !rwItems.length;
            rewind.querySelector('._rw_keep').style.display = rwItems.length ? '' : 'none';
        }
        // «Подписать» во «Моих»: подпись вместо заголовка под кадром; Enter — записать, Esc — как было
        function signStart() {
            const m = rwItems[rwAt];
            const cap = rewind.querySelector('._rw_cap');
            if (!m || m.kind === 'auto' || m.kind === 'line' || cap.querySelector('input')) return;
            const input = document.createElement('input');
            input.type = 'text';
            input.maxLength = 80;
            input.value = m.label || '';
            input.placeholder = T.moment_sign_ph;
            input.setAttribute('aria-label', T.moment_sign_title);
            const b = cap.querySelector('b');
            b.replaceWith(input);
            input.focus();
            input.select();
            let done = false;
            const finish = async (save) => {
                if (done) return;
                done = true;
                const label = input.value.trim().slice(0, 80);
                if (save && label !== (m.label || '')) {
                    try {
                        const res = await fetch(url(`/${encodeURIComponent(m.id)}`), { method: 'PATCH', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ label }) });
                        if (!res.ok) throw new Error(String(res.status));
                        m.label = label;
                    } catch (e) { gameNote(T.moment_sign_failed); }
                }
                const at = rwAt;
                renderStrip();
                select(Math.min(at, rwItems.length - 1), { first: true });
            };
            input.addEventListener('keydown', (e) => {
                e.stopPropagation();
                if (e.key === 'Enter') { e.preventDefault(); finish(true); } else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
            });
            input.addEventListener('keyup', (e) => e.stopPropagation());
            input.addEventListener('blur', () => finish(true));
        }
        async function openRewind({ over = false, ease = 0, atLine = false } = {}) {
            if (hidden()) return;
            setClean(false);
            // Меню ⚙ держит игру: точка загрузилась бы под ним, а на экране осталась бы прежняя картинка
            closeMenu();
            if (!rewind) buildRewind();
            rwOver = over;
            rwTouched = false;
            rwFailed = false;
            rwEase = over ? ease : 0;
            rwPicks = {};
            rewind.classList.remove('_ease', '_talk', '_noname');
            rewind.querySelector('._rw_ease').style.display = 'none';
            rwItems = [];
            rwAll = [];
            rewind.querySelector('._rw_title').textContent = over ? T.rewind_over : T.rewind_title;
            rewind.querySelector('._rw_sub').textContent = over ? T.rewind_over_hint : '';
            renderKeys();
            rewind.querySelector('._rw_tabs').style.display = 'none';
            rewind.querySelector('._rw_preview').style.display = 'none';
            const strip = rewind.querySelector('._rw_strip');
            strip.innerHTML = `<div class="_rw_empty">${T.marks_loading}</div>`;
            rewind.querySelector('._rw_go').disabled = true;
            rewind.querySelector('._rw_keep').style.display = 'none';
            // Подпись и кнопки — о точке прошлого раза: пока эти грузятся (или их нет), не показываем
            rewind.querySelector('._rw_act').style.display = 'none';
            try { if (typeof Input !== 'undefined' && Input.clear) Input.clear(); } catch (e) { /* без сброса */ }
            rewind.style.display = 'flex';
            // Рамка прячет своё, пока перемотка на экране: значок «Вместе» лёг бы на её вкладки, а его шторка — на ленту
            if (FRAMED) try { window.parent.postMessage({ type: 'rpg:rewind', on: true }, '*'); } catch (e) { /* без рамки */ }
            holdGame('rewind', true);
            const shown = ++openRewind.turn;
            let items = [];
            let trail = [];
            try {
                [items, trail] = await Promise.all([fetchList(), fetchTrail()]);
                items = lastExits(items.filter((m) => m.kind === 'auto' || (m.kind === 'mark' && m.save)));
            } catch (e) { items = []; rwFailed = true; }
            // Закрыли, пока грузилось, или открыли снова — этот ответ уже не нужен
            if (shown !== openRewind.turn || rewind.style.display === 'none') return;
            // На экране «Игра окончена» без точек показывать нечего — пусть идёт как шла. Не загрузились — «Повторить»
            if (over && !items.length && !rwFailed) { closeRewind(); return; }
            rwRun = new Set(trail);
            try { rwLine = $gameSystem._rpgLine || ''; } catch (e) { rwLine = ''; }
            // Старые слева, новые справа — как на ленте времени; выбрана последняя
            rwAll = items.sort((a, b) => a.at - b.at);
            // Открыли — сначала это прохождение; после проигрыша — тоже. Выбранная в прошлый раз группа могла опустеть
            rwAll = [...lines, ...rwAll].sort((a, b) => a.at - b.at);
            // «Реплики» — только пока держат ⌫ (holdBack): короткое нажатие после удержания открывает, как раньше
            if (over || rwGroup === 'lines' || !presentGroups().includes(rwGroup) || !showTabs(presentGroups())) rwGroup = firstGroup();
            renderTabs();
            renderStrip();
            // После проигрыша — последняя точка перед боем, если она свежая: обычно туда и надо
            let pick = rwItems.length - 1;
            if (over) {
                for (let k = rwItems.length - 1; k >= 0; k--) {
                    if (rwItems[k].why === 'battle' && Date.now() - rwItems[k].at < 15 * 60e3) { pick = k; break; }
                }
            }
            select(pick, { first: true });
            // Точек с сервера нет, а реплики в памяти есть — показываем их и говорим, почему только их
            if (rwFailed && rwItems.length) gameNote(T.rewind_failed);
            // Колесо и жест от края (linesBack): посреди разговора — сразу «Реплики», на прошлой (последняя — та, что на экране)
            if (atLine && !over && presentGroups().includes('lines')) { setGroup('lines'); select(rwItems.length - 2, { first: true }); }
            // Второй проигрыш на том же бою и точка перед ним есть — можно облегчить
            if (rwEase && easePoint()) {
                rewind.classList.add('_ease');
                rewind.querySelector('._rw_ease').style.display = '';
                rewind.querySelector('._rw_sub').textContent = T.ease_sub;
            }
            // Шапка набрала свою высоту (вкладки появляются только с точками): строка, что уже на экране, — под неё
            stackCol();
        }
        // Точка перед боем, из которой облегчать: последняя, свежая (как выбор после проигрыша)
        const easePoint = () => rwAll.filter((m) => m.kind !== 'line' && m.why === 'battle' && Date.now() - m.at < 15 * 60e3).sort((a, b) => b.at - a.at)[0] || null;
        // Кадр точки — строкой data: (так моменты и уходят на сервер). Нет кадра — момент без него
        const thumbOf = (id) => fetch(url(`/${encodeURIComponent(id)}/thumb`), { credentials: 'same-origin' })
            .then((res) => (res.ok ? res.blob() : null))
            .then((blob) => (blob && /^image\/jpe?g$/.test(blob.type) ? new Promise((resolve) => {
                const reader = new FileReader();
                reader.onload = () => resolve(String(reader.result || ''));
                reader.onerror = () => resolve('');
                reader.readAsDataURL(blob);
            }) : ''))
            .catch(() => '');
        // «Облегчить этот бой»: сначала момент «До облегчения» — тот же сейв перед боем, точкой «перед читом» (хранится 20 последних,
        // в «Мои» не попадает), потом чит-меню облегчает этот отряд (cheats.js: easeTroop,
        // до победы над ним), и игра идёт с точки перед боем. Чит-меню не загрузилось — ничего не меняем
        async function easeBattle() {
            const troop = rwEase;
            const m = easePoint();
            const btn = rewind.querySelector('._rw_ease');
            if (!troop || !m || btn.disabled || hidden()) return;
            btn.disabled = true;
            // Закрыли, пока грузилось, или вернулись в другую точку — передумали (как в jump)
            const turn = openRewind.turn, off = () => turn !== openRewind.turn || !rewindShown();
            let json = null, lost = T.rewind_gone;
            try { json = await fetchValue(m.id); } catch (e) { if (e.message !== '404') lost = T.mark_load_failed; }
            if (off()) { btn.disabled = false; return; }
            if (!json) {
                btn.disabled = false;
                gameNote(lost);
                openRewind({ over: rwOver, ease: troop });
                return;
            }
            let cheats = null;
            try { cheats = await loadCheats(); } catch (e) { cheats = null; }
            if (!cheats || !cheats.actions || typeof cheats.actions.easeTroop !== 'function') {
                btn.disabled = false;
                gameNote(T.ease_failed);
                return;
            }
            let kept = false;
            try {
                const thumb = m.thumb ? await thumbOf(m.id) : '';
                const r = await post({ kind: 'auto', why: 'cheat', label: T.ease_moment, map: m.map || '', value: json, thumb, shot: '', playtime: m.playtime || 0, id: newId(), parent: m.id, line: m.line || '' });
                kept = !!(r && r.id);
                if (kept) journal({ kind: 'shot', label: T.ease_moment, mark: r.id });
            } catch (e) { kept = false; }
            if (off()) { btn.disabled = false; return; }
            // Сейв не загрузился — игра осталась, где была: облегчение не оставляем до победы, а возвращаем как было
            const was = Number(cheats.actions.mode && cheats.actions.mode.easyTroop) || 0;
            cheats.actions.easeTroop(troop);
            btn.disabled = false;
            closeRewind();
            try {
                await applySave(json);
                gameNote(kept ? T.ease_done : T.ease_no_moment);
            } catch (e) {
                cheats.actions.easeTroop(was);
                gameNote(T.mark_load_failed);
            }
        }
        // «Назад» в библиотеке при открытой перемотке закрывает её (closeLayer)
        window.__rpgRewindShut = () => { if (!rewind || rewind.style.display === 'none') return false; closeRewind(); return true; };
        function closeRewind() {
            if (!rewind) return;
            if (FRAMED) try { window.parent.postMessage({ type: 'rpg:rewind', on: false }, '*'); } catch (e) { /* без рамки */ }
            rewind.style.display = 'none';
            holdGame('rewind', false);
            stackCol();
            try { if (typeof Input !== 'undefined' && Input.clear) Input.clear(); } catch (e) { /* без сброса */ }
            if (window.__rpgRelatch) window.__rpgRelatch();
        }
        async function jump() {
            const m = rwItems[rwAt];
            const go = rewind.querySelector('._rw_go');
            if (!m || go.disabled || hidden()) return;
            // Отовсюду, и из боя: загрузка уводит на карту, бой кончается, как при загрузке с экрана загрузки
            go.disabled = true;
            const turn = ++openRewind.turn;
            // Несохранённое не пропадает: где был — снимаем сейчас (с карты), «До перемотки»; передумали — вернуться туда.
            // Отправляем после того, как забрали точку, куда идём: новая «До перемотки» могла вытеснить её из запаса
            // К реплике моложе минуты — без неё: терять нечего, а хранится таких пять, и перечитывание вытеснило бы ту, что нужна
            let back = null;
            if (!rwOver && !(m.kind === 'line' && Date.now() - m.at < 60e3)) { try { back = capture({ kind: 'auto', why: 'back', side: true }); } catch (e) { back = null; } }
            let json = null, lost = T.rewind_gone;
            if (m.kind === 'line') json = m.value;
            // «Точки уже нет» — только если её правда нет (404): при обрыве связи она цела
            else try { json = await fetchValue(m.id); } catch (e) { if (e.message !== '404') lost = T.mark_load_failed; }
            // Закрыли, пока точка грузилась, — передумали; нажали на другой — нужна та
            if (turn !== openRewind.turn || !rewindShown()) return;
            go.disabled = false;
            if (!json) {
                // Точку сменили новые, пока плёнка была открыта, — сказать и показать, что есть сейчас
                gameNote(lost);
                openRewind({ over: rwOver, ease: rwEase });
                return;
            }
            // Не записалась (или сервер молчит) — о ней не говорим
            const safe = back ? Promise.race([post(back).then((r) => !!(r && r.id), () => false), new Promise((done) => setTimeout(() => done(false), 5000))]) : false;
            closeRewind();
            // Игра уже в другой точке: карточка и подсказки о прежней — закрыть
            if (window.__rpgPanel) window.__rpgPanel.close();
            if (m.kind === 'line') {
                // Реплики после неё — уже другое будущее: дальше игра их запишет заново
                lines.splice(lines.indexOf(m) + 1);
                edge = null;
                replay = true;
                noted = false;
                restoringLine = true;
                // Флаг держим, пока сейв не подменён (это уже в пустой сцене, позже)
                try { await applySave(json, m.edge); } catch (e) { gameNote(T.mark_load_failed); } finally { restoringLine = false; }
                return;
            }
            try { await applySave(json); } catch (e) { gameNote(T.mark_load_failed); return; }
            // Игра уже другая, а почему — видно не сразу (карточку могли задеть): говорим, как вернуться
            if (await safe) gameNote(T.rewind_back_note);
        }
        async function keep() {
            const m = rwItems[rwAt];
            if (!m || m.kind !== 'auto' || m.pin) return;
            try {
                const res = await fetch(url(`/${encodeURIComponent(m.id)}/keep`), { method: 'POST', credentials: 'same-origin' });
                if (res.status === 409) { gameNote(T.mark_full); return; }
                if (!res.ok) throw new Error(String(res.status));
                m.kind = 'mark';
                // Теперь она — в «Моих»: счётчики групп и лента — заново, выбор — на том же месте
                const at = rwAt;
                if (!presentGroups().includes(rwGroup)) rwGroup = firstGroup();
                renderTabs();
                renderStrip();
                select(Math.min(at, rwItems.length - 1), { first: true });
                gameNote(T.rewind_kept_note);
            } catch (e) {
                gameNote(T.mark_failed);
            }
        }
        openRewind.turn = 0;
        const toggleRewind = () => (rewind && rewind.style.display !== 'none' ? closeRewind() : openRewind());
        // Колесо мыши и жест от правого края (setupMouseReading, setupTapToRead): закрыта — открыть на прошлой реплике, как первый
        // шаг зажатого ⌫; открыта — шаг назад. Вперёд дальше самой новой — «сейчас»: плёнка закрывается, игра идёт как шла
        rewindShown = () => !!rewind && rewind.style.display !== 'none';
        rewindTalk = () => rewindShown() && rewind.classList.contains('_talk');
        linesBack = () => { if (rewindShown()) pickBy(-1); else openRewind({ atLine: true }); };
        linesForward = () => {
            if (!rewindShown()) return;
            if (rwAt < rwItems.length - 1) pickBy(1);
            // «Игра окончена»: «сейчас» — это проигрыш, и лишний щелчок колеса увёл бы на титул
            else if (!rwOver) closeRewind();
        };

        // P — запомнить момент, Backspace — перемотка. F8 и F9 — тоже, но на ноутбуках и клавиатурах Mac это медиаклавиши
        // (пауза, следующий трек): браузер их не получает, а плеер в соседней вкладке — да. Раньше игры (захват); в
        // полях ввода и на экране ввода имени — буквы и стирание, не наши. Нажатые в библиотеке, мимо рамки игры,
        // приходят сообщением rpg:key (GameFrame)
        const KEY_ACTION = { KeyP: 'shot', F8: 'shot', Backspace: 'rewind', F9: 'rewind' };
        // P при открытой плёнке — «Оставить» выбранную точку, как S: снимок под ней не виден, а кнопки плашки не нажать
        const doAction = (action) => {
            if (action === 'rewind') toggleRewind();
            else if (action === 'shot' && !rewindShown()) takeShot();
            else if (action === 'shot' && rwGroup !== 'own') keep();
        };
        // Как на Switch: зажали ⌫ (LT геймпада) — плёнка открывается и сама идёт назад, чем дольше держать — тем дальше;
        // отпустили — стоит, Enter — туда. Посреди разговора — по репликам, по одной. Короткое нажатие — как было: открыть
        // и выбрать самому (на последней точке прохождения)
        let holdTimer = 0;
        const holdBack = (on) => {
            clearInterval(holdTimer);
            holdTimer = 0;
            if (!on) return;
            const started = Date.now();
            let talking = false;
            try { talking = $gameMessage.isBusy(); } catch (e) { talking = false; }
            let turned = false;
            holdTimer = setInterval(() => {
                if (!rewind || rewind.style.display === 'none') { holdBack(false); return; }
                if (Date.now() - started < 450 || !rwItems.length) return;
                // Первый шаг — на «Реплики» (на последней из них — та, что на экране) и сразу к предыдущей
                if (!turned && talking && rwGroup !== 'lines' && presentGroups().includes('lines')) setGroup('lines');
                turned = true;
                pickBy(-1);
            }, 180);
        };
        // Кнопки «момент» и «перемотка» на экранном пульте (setupTouchControls): те же P и Backspace. «Перемотка» держится, как ⌫
        const rewindDown = () => {
            if (hidden()) return;
            const opening = !(rewind && rewind.style.display !== 'none');
            doAction('rewind');
            if (opening) holdBack(true);
        };
        window.addEventListener('keydown', (e) => {
            const action = KEY_ACTION[e.code];
            if (!action || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || hidden()) return;
            const t = e.target;
            if ((t && t.closest && t.closest('input, textarea, select, [contenteditable="true"]'))
                || (typeof Scene_Name !== 'undefined' && SceneManager._scene instanceof Scene_Name)) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            if (e.repeat) return;
            const opening = action === 'rewind' && !(rewind && rewind.style.display !== 'none');
            doAction(action);
            if (opening) holdBack(true);
        }, true);
        window.addEventListener('keyup', (e) => { if (KEY_ACTION[e.code] === 'rewind') holdBack(false); }, true);
        // Ушли из окна с зажатой клавишей — её отпускания не будет
        window.addEventListener('blur', () => holdBack(false));
        document.addEventListener('visibilitychange', () => { if (document.hidden) holdBack(false); });
        window.addEventListener('message', (e) => {
            if (e.source === window.parent && e.data && e.data.type === 'rpg:key' && !hidden()) doAction(e.data.action);
        });

        addMenuItem({ id: '_sys_shot', icon: 'star', label: T.shot, short: T.shot_short, onClick: () => { closeMenu(); setTimeout(takeShot, 150); } });
        addMenuItem({ id: '_sys_rewind', icon: 'rewind', label: T.rewind, short: T.rewind_short, onClick: () => { closeMenu(); openRewind(); } });

        // Первый запуск игры в этом браузере — один раз карточка с нашими клавишами: без неё о них не узнать. Снова —
        // пунктом ⚙ «Клавиши». Буква, которую занимает эта игра, — не наша (onOurKey), её и не показываем.
        // На телефоне клавиш нет — там касание и пункты меню игры
        function keysCard() {
            if (hidden() || document.getElementById('_sys_panel')?.classList.contains('_open')) return;
            document.getElementById('_keys')?.remove();
            try { localStorage.setItem('rpgfix_keys_seen', '1'); } catch (e) { /* без хранилища — покажем и в следующий раз */ }
            const touch = !!(window.matchMedia && matchMedia('(pointer: coarse)').matches);
            // Ниже верхнего ряда: там справа кнопки меню игры, а по центру на несколько секунд встаёт плашка сохранения —
            // карточка на самом верху закрывала и её, и кнопки
            // Телефон лёжа: там каждая строка на счету — карточка у самого верха, между краем и кнопками угла (⚙, ⌨, «Рядом»)
            const low = window.innerHeight < 500 && window.innerWidth > window.innerHeight;
            const card = document.createElement('div');
            card.id = '_keys';
            card.setAttribute('role', 'status');
            // border-box: ширина «экран − 24 px» — вместе с полями, иначе на телефоне карточка вылезала за края на 3 px
            card.style.cssText = `position:fixed;z-index:2147483630;top:calc(max(12px,env(safe-area-inset-top)) + ${low ? 0 : 56}px);left:var(--rpg-cx,50%);transform:translateX(-50%);box-sizing:border-box;width:min(460px,calc(var(--rpg-aw,100vw) - ${low ? 336 : 24}px));`
                + `padding:${low ? '8px 12px' : '12px 14px'};`
                + 'border-radius:var(--mk-radius-lg);background:var(--mk-bg-card);border:1px solid var(--mk-line-window);color:var(--mk-text);'
                + 'font:400 14px/1.45 var(--mk-font);box-shadow:0 12px 32px rgba(0,0,0,0.5);cursor:pointer;transition:opacity .3s';
            const title = document.createElement('b');
            // Заголовок — кремовый, как заголовки разделов библиотеки: золото только у действий и выбранного
            title.style.cssText = 'display:block;color:var(--mk-text);font-weight:600;margin-bottom:4px';
            title.textContent = T.keys_title;
            card.appendChild(title);
            // Жесты — только там, где касание листает (не «Касания по игре»); колесо и правая кнопка — если они не у плагина игры
            const lines = touch ? [T.keys_touch, T.keys_touch_hide, ...(window.__rpgTouchEnabled ? [] : [T.keys_touch_hold, T.keys_touch_up, T.keys_touch_edge])]
                : [T.keys_moment, T.keys_rewind, ...(gamePlugin(BACKLOG_PLUGIN) ? [] : [T.keys_wheel]), T.keys_skip,
                    ...keyHelp.filter((k) => freeKey(k.keyCode)).map((k) => k.text), ...(gamePlugin(HIDE_PLUGIN) ? [] : [T.keys_rmb]), T.keys_hide];
            // Геймпад подключён — и его кнопки (setupPadKeys)
            if (navigator.getGamepads && [...navigator.getGamepads()].some(Boolean)) lines.push(T.keys_pad);
            // «P — запомнить момент»: клавиша — рамкой _mk_key, как в меню ⚙ и перемотке, подпись рядом без тире.
            // Строка геймпада («Геймпад: RT…») и касания — текстом: в них не одна клавиша
            for (const text of lines) {
                const line = document.createElement('div');
                const m = touch ? null : /^([^—:]{1,24}?) — (.+)$/.exec(text);
                if (m) {
                    line.style.cssText = 'display:flex;align-items:baseline;gap:8px;margin-top:5px';
                    const kbd = document.createElement('kbd');
                    kbd.className = '_mk_key';
                    kbd.textContent = m[1];
                    const what = document.createElement('span');
                    what.textContent = m[2];
                    line.append(kbd, what);
                } else {
                    line.style.marginTop = '5px';
                    line.textContent = text;
                }
                card.appendChild(line);
            }
            // Любая клавиша или касание прячет карточку; саму клавишу игра получает как обычно. Касание мимо карточки зовёт _hide из самого
            // раннего слушателя (setupUIAndGamepad)
            const hide = () => {
                window.removeEventListener('keydown', hide, true);
                card.style.opacity = '0';
                setTimeout(() => card.remove(), 300);
            };
            card._hide = hide;
            card._at = performance.now();
            card.addEventListener('click', hide);
            window.addEventListener('keydown', hide, true);
            document.body.appendChild(card);
            setTimeout(hide, 14000);
        }
        addMenuItem({ id: '_sys_keys', icon: 'keys', label: T.keys_help, onClick: () => { closeMenu(); keysCard(); } });
        // «Галерея» — найденные сцены и кадры этой игры поверх игры, игра на паузе (рамка: rpg:gallery-open без человека, rpg:hold).
        // Вне рамки библиотеки (игру открыли отдельно) пункта нет: открывать нечему
        if (window.parent !== window) addMenuItem({ id: '_sys_gallery', icon: 'film', label: T.gallery_menu, onClick: () => { closeMenu(); try { window.parent.postMessage({ type: 'rpg:gallery-open', id: '' }, '*'); } catch (e) { /* без рамки */ } } });

        // ============================================================================
        // ПОКАЗАТЬ ПУТЬ: метка над целью подсказки («Показать» в ⚙ «Подсказки») и «Отведи меня» — герой сам идёт к цели пешком.
        // Только на этой карте. Ничего не нажимает за человека: встаёт рядом, лицом к цели (дверь, событие, человек), шаг внутрь — его.
        // Метка и плашка — свой DOM поверх холста по клетке цели (в игру и сейвы ничего не пишется); холст на телефоне уже, чем игра
        // ($gameMap.tileWidth × масштаб холста), поэтому всё считается от размера холста на странице
        // ============================================================================
        const GOAL_DIRS = [[2, 0, 1], [4, -1, 0], [6, 1, 0], [8, 0, -1]];
        const GOAL_LIMIT = 20000;   // клеток при поиске пути: большая карта не должна подвесить кадр
        const GOAL_STEP = 1000;     // шаг, что не удаётся дольше секунды (кто-то встал на пути), — «дальше не пройти»
        const GOAL_PAUSE = 1500;    // сообщение или событие дольше этого — человек уже занят другим: ходьба кончается
        // Путь по клеткам в четыре стороны — тем же canPass, что у движка. Цель — соседняя клетка, с которой цель впереди (люди и
        // двери твёрдые, в них не войти). env: { w, h, loopX, loopY, from, to, canPass(x, y, d), blocked(x, y) }. blocked — клетки,
        // куда наступать нельзя (событие по касанию: дверь открылась бы сама). → { dirs, cells, face } или null, если пути нет
        function goalPath(env) {
            const { w, h, from, to } = env;
            const wrap = (v, n, loop) => (loop ? ((v % n) + n) % n : v);
            const step = (x, y, dx, dy) => ({ x: wrap(x + dx, w, env.loopX), y: wrap(y + dy, h, env.loopY) });
            const inMap = (p) => p.x >= 0 && p.y >= 0 && p.x < w && p.y < h;
            const facing = (x, y) => {
                for (const [d, dx, dy] of GOAL_DIRS) { const n = step(x, y, dx, dy); if (n.x === to.x && n.y === to.y) return d; }
                return 0;
            };
            const prev = new Int32Array(w * h).fill(-2);
            const start = from.x + from.y * w;
            prev[start] = -1;
            const queue = [start];
            let goal = -1;
            let face = 0;
            for (let i = 0; i < queue.length && i < GOAL_LIMIT; i++) {
                const cur = queue[i], x = cur % w, y = (cur / w) | 0;
                face = facing(x, y);
                if (face || (x === to.x && y === to.y)) { goal = cur; break; }
                for (const [d, dx, dy] of GOAL_DIRS) {
                    const n = step(x, y, dx, dy);
                    if (!inMap(n)) continue;
                    const k = n.x + n.y * w;
                    if (prev[k] !== -2 || !env.canPass(x, y, d) || (env.blocked && env.blocked(n.x, n.y))) continue;
                    prev[k] = cur;
                    queue.push(k);
                }
            }
            if (goal < 0) return null;
            const idx = [];
            for (let c = goal; c !== -1; c = prev[c]) idx.push(c);
            idx.reverse();
            const cells = idx.map((c) => ({ x: c % w, y: (c / w) | 0 }));
            const dirs = [];
            for (let i = 1; i < cells.length; i++) {
                const a = cells[i - 1], b = cells[i];
                dirs.push(GOAL_DIRS.find(([, dx, dy]) => { const n = step(a.x, a.y, dx, dy); return n.x === b.x && n.y === b.y; })[0]);
            }
            return { dirs, cells, face };
        }
        // Что делать ходьбе в этом кадре (Game_Player.moveByInput). s — её состояние, p — что видно сейчас: { now, moving, canMove,
        // input, pos, canPass(d) }. → { act: 'step', dir } | 'wait' | 'done' | { act: 'stop', why }. Сообщение, событие и бой сами
        // ставят canMove() в false — тут пауза; затянулась, или кадров не было (бой, меню) — человек занят другим, идти дальше не надо
        function goalWalk(s, p) {
            if (s.lastTick && p.now - s.lastTick > GOAL_PAUSE) return { act: 'stop', why: 'late' };
            s.lastTick = p.now;
            if (p.input) return { act: 'stop', why: 'input' };
            if (p.moving) return { act: 'wait' };
            while (s.i < s.dirs.length && s.cells[s.i + 1].x === p.pos.x && s.cells[s.i + 1].y === p.pos.y) s.i++;
            const here = s.cells[s.i];
            if (here.x !== p.pos.x || here.y !== p.pos.y) return { act: 'stop', why: 'off' };
            if (s.i >= s.dirs.length) return { act: 'done' };
            if (!p.canMove) {
                s.pausedAt = s.pausedAt || p.now;
                return p.now - s.pausedAt > GOAL_PAUSE ? { act: 'stop', why: 'pause' } : { act: 'wait' };
            }
            s.pausedAt = 0;
            if (s.issuedI !== s.i) { s.issuedI = s.i; s.issuedAt = p.now; }
            if (p.now - s.issuedAt > GOAL_STEP) return { act: 'stop', why: 'blocked' };
            // Шаг в занятую клетку движок засчитал бы касанием двери впереди: смотрим заранее
            return p.canPass(s.dirs[s.i]) ? { act: 'step', dir: s.dirs[s.i] } : { act: 'wait' };
        }
        // Клетка цели на странице: r — холст (getBoundingClientRect), k — страничных пикселей в пикселе игры, ax/ay — клетка на экране
        // (adjustX/adjustY, может быть дробной); inside — клетка вся в кадре
        function goalCell(r, k, tw, th, ax, ay) {
            const w = tw * k, h = th * k, left = r.left + ax * tw * k, top = r.top + ay * th * k;
            const inside = left >= r.left - 0.5 && top >= r.top - 0.5 && left + w <= r.right + 0.5 && top + h <= r.bottom + 0.5;
            return { left, top, w, h, cx: left + w / 2, cy: top + h / 2, inside, r };
        }
        // Точка на краю холста в сторону цели (луч из центра, обрезанный прямоугольником с отступом) и угол к цели
        function goalEdge(c, margin) {
            const R = c.r, mx = R.left + R.width / 2, my = R.top + R.height / 2;
            const dx = c.cx - mx, dy = c.cy - my;
            const t = Math.min((R.width / 2 - margin) / Math.max(1e-6, Math.abs(dx)), (R.height / 2 - margin) / Math.max(1e-6, Math.abs(dy)), 1);
            const len = Math.hypot(dx, dy) || 1;
            return { x: mx + dx * t, y: my + dy * t, ux: dx / len, uy: dy / len, deg: Math.atan2(dy, dx) * 180 / Math.PI };
        }
        function setupGoal() {
            const ARROW = '<path d="M10.5 2h7v14h7L14 31 3.5 16h7z" fill="#c9a84c" stroke="#080706" stroke-width="2.6" stroke-linejoin="round" paint-order="stroke"/>';
            let goal = null;       // { map, ev, name }
            let mode = 'idle';     // idle | walk | done | stuck
            let walk = null;
            let route = { key: '', at: 0, steps: -1, why: '' };
            let stuckWhy = '';     // почему «Отведи меня» не вышло: event | far | '' (кто-то встал на пути)
            let raf = 0;
            let doneTimer = 0;
            let hooked = false;
            let dom = null;
            const nameless = (v) => !v || /^(?:EV)?\d+$/i.test(String(v).trim());
            const eventOf = () => { try { return goal ? $gameMap.event(goal.ev) : null; } catch (e) { return null; } };
            const sameMap = () => { try { return $gameMap.mapId() === goal.map; } catch (e) { return false; } };
            const eventHere = (ev) => { try { return !!ev && $gameMap.mapId() === ev.map && !!$gameMap.event(ev.ev); } catch (e) { return false; } };
            const phone = () => TOUCH_FIRST;
            // Куда наступать нельзя: событие, что срабатывает от касания (дверь, ловушка), — герой вошёл бы в него сам
            const touchy = (x, y) => {
                try { return $gameMap.eventsXy(x, y).some((e) => !e._erased && e._pageIndex >= 0 && (e._trigger === 1 || e._trigger === 2) && !e.isThrough()); } catch (e) { return false; }
            };
            const pathNow = (ignoreTouch) => {
                const ev = eventOf();
                if (!ev) return null;
                return goalPath({ w: $gameMap.width(), h: $gameMap.height(), loopX: $gameMap.isLoopHorizontal(), loopY: $gameMap.isLoopVertical(),
                    from: { x: $gamePlayer.x, y: $gamePlayer.y }, to: { x: ev.x, y: ev.y }, canPass: (x, y, d) => $gamePlayer.canPass(x, y, d), blocked: ignoreTouch ? null : touchy });
            };
            // Пути нет — из-за события по касанию на дороге (без него путь есть) или вообще (закрытая часть карты)
            const whyNot = () => (pathNow(true) ? 'event' : 'far');
            // Сколько шагов отсюда — для плашки и компаса; считаем, когда герой или цель сменили клетку, не чаще раза в 300 мс
            function steps() {
                const ev = eventOf();
                if (!ev) return -1;
                const key = `${$gamePlayer.x},${$gamePlayer.y},${ev.x},${ev.y}`;
                if (key !== route.key && Date.now() - route.at > 300) {
                    const p = pathNow();
                    route = { key, at: Date.now(), steps: p ? p.dirs.length : -1, why: p ? '' : whyNot() };
                }
                return route.steps;
            }
            function css() {
                if (document.getElementById('_goal_css')) return;
                const st = document.createElement('style');
                st.id = '_goal_css';
                st.textContent = `
                    #_goal { position: fixed; inset: 0; z-index: 2147483000; pointer-events: none; font-family: var(--mk-font); }
                    #_goal * { box-sizing: border-box; }
                    #_goal ._g_abs { position: absolute; left: 0; top: 0; will-change: transform; }
                    #_goal ._g_arrow { display: block; overflow: visible; animation: _g_sway 1.1s ease-in-out infinite alternate; }
                    @keyframes _g_sway { from { transform: translateY(0); } to { transform: translateY(4px); } }
                    #_goal ._g_lab { padding: 4px 9px; border: 1px solid var(--mk-gold-line); border-radius: var(--mk-radius-sm); background: var(--mk-plate); color: var(--mk-text);
                        font: 500 13px/1.25 var(--mk-font); white-space: nowrap; }
                    #_goal ._g_disc { width: 56px; height: 56px; border-radius: 50%; border: 1px solid var(--mk-gold-line-strong); background: var(--mk-plate); }
                    #_goal ._g_disc svg { position: absolute; left: 14px; top: 11px; overflow: visible; }
                    #_goal ._g_plate { position: fixed; left: var(--rpg-cx, 50%); top: 15px; transform: translateX(-50%); width: max-content; max-width: min(calc(var(--rpg-aw, 100vw) - 24px), 560px); display: flex; align-items: center; gap: 14px;
                        padding: 7px 7px 7px 14px; border: 1px solid var(--mk-line-window); border-left: 3px solid var(--mk-gold); border-radius: var(--mk-radius-sm); background: var(--mk-plate);
                        color: var(--mk-text); font: 500 13px/1.35 var(--mk-font); pointer-events: auto; }
                    /* Узкая область игры: плашка во всю её ширину, а кнопки — под подписью (столбик С; высота — colTop) */
                    #_goal ._g_plate._narrow { width: calc(var(--rpg-aw, 100vw) - 24px); flex-wrap: wrap; }
                    #_goal ._g_plate._narrow ._g_t { flex-basis: 100%; }
                    #_goal ._g_plate._narrow ._mk_x { margin-left: auto; }
                    /* Три кнопки на узкой плашке: короче отступы, чтобы имя цели не ломалось посреди слова */
                    #_goal ._g_plate._narrow { gap: 8px; } #_goal ._g_plate._narrow ._g_btn { padding: 0 9px 0 8px; gap: 6px; } #_goal ._g_plate._narrow ._g_btn._ghost { padding: 0 9px; }
                    #_goal ._g_plate._stuck { border-left-color: var(--mk-danger); }
                    #_goal ._g_plate._done { border-left-color: var(--mk-ok); }
                    /* Меньше 140 точек под имя не оставляем: ряд тогда честно не помещается, и кнопки уходят под подпись (_narrow). Раньше имя
                       сжималось до 36–60 точек и рвалось посреди слова, а _narrow не включался никогда */
                    #_goal ._g_t { flex: 1; min-width: 140px; }
                    #_goal ._g_t b { display: block; color: var(--mk-gold-light); font-weight: 600; font-size: 14px; overflow-wrap: break-word; }
                    #_goal ._g_t small { display: block; color: var(--mk-text-dim); font-size: 12px; font-weight: 400; line-height: 1.35; }
                    #_goal ._g_btn { flex-shrink: 0; display: inline-flex; align-items: center; gap: 8px; min-height: 36px; padding: 0 14px 0 11px; border: 1px solid var(--mk-gold); border-radius: var(--mk-radius-sm);
                        background: var(--mk-gold-fill); color: var(--mk-gold-light); font: 600 13px/1 var(--mk-font); white-space: nowrap; cursor: pointer; }
                    #_goal ._g_btn svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
                    #_goal ._g_btn._ghost { border-color: var(--mk-line-chip); background: transparent; color: var(--mk-text); padding: 0 14px; }
                    @media (hover: hover) { #_goal ._g_btn:hover { border-color: var(--mk-gold-light); color: var(--mk-gold-light); } }
                    #_goal ._g_btn:active { border-color: var(--mk-gold-light); color: var(--mk-gold-light); }
                    #_goal ._g_plate ._mk_x { width: 34px; min-width: 34px; height: 34px; }
                    @media (pointer: coarse) { #_goal ._g_btn { min-height: 44px; } #_goal ._g_plate ._mk_x { width: 44px; min-width: 44px; height: 44px; } }
                    #_goal ._g_plate._walk { padding-left: 16px; }
                    #_goal ._g_plate._walk::before { margin-right: 4px; }
                    #_goal ._g_catch { position: fixed; inset: 0; z-index: -1; padding: 0; border: 0; background: transparent; pointer-events: auto; cursor: pointer; }
                    @media (prefers-reduced-motion: reduce) { #_goal ._g_arrow { animation: none; } }
                `;
                document.head.appendChild(st);
            }
            const abs = (parent, cls) => { const e = document.createElement('div'); e.className = `_g_abs ${cls}`; parent.appendChild(e); return e; };
            function build() {
                if (dom) return;
                css();
                const root = document.createElement('div');
                root.id = '_goal';
                const mark = abs(root, '');
                mark.innerHTML = `<svg class="_g_arrow" width="28" height="34" viewBox="0 0 28 34" aria-hidden="true">${ARROW}</svg>`;
                const lab = abs(root, '_g_lab');
                const disc = abs(root, '_g_disc');
                disc.innerHTML = `<svg width="28" height="34" viewBox="0 0 28 34" aria-hidden="true" style="transform-origin:14px 17px">${ARROW}</svg>`;
                const plate = document.createElement('div');
                plate.className = '_g_plate';
                plate.setAttribute('role', 'status');
                root.appendChild(plate);
                // Касания и клавиши с плашки — не игре: иначе движок принял бы нажатие за касание карты и герой пошёл бы туда
                ['keydown', 'keyup', 'keypress', 'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'touchmove', 'wheel', 'contextmenu'].forEach((t) => plate.addEventListener(t, (e) => {
                    e.stopPropagation();
                }, { passive: true }));
                plate.addEventListener('click', (e) => {
                    const b = e.target && e.target.closest && e.target.closest('button');
                    if (!b) return;
                    if (b.dataset.act === 'go') start();
                    else if (b.dataset.act === 'list') { if (api.where) api.where(); }
                    else if (b.dataset.act === 'stop') stop('idle');
                    else clear();
                });
                document.body.appendChild(root);
                dom = { root, mark, lab, disc, needle: disc.firstChild, plate, catcher: null, sig: '', labSig: '', lw: 0, lh: 0 };
            }
            // Плашка цели: имя и «N шагов отсюда» с кнопкой, «Иду к цели», «На месте» или «Дальше не пройти». Перестраивается, только
            // когда сменился текст: иначе кнопка исчезала бы из-под пальца посреди нажатия
            const X = `<button type="button" class="_mk_x" data-act="clear" aria-label="${T.goal_clear}">${icon('close')}</button>`;
            function plate(n) {
                const name = nameless(goal.name) ? '' : goal.name;
                const why = mode === 'stuck' ? stuckWhy : n < 0 ? route.why : '';
                // Область игры сменилась (открыли панель П, повернули экран) — плашка встаёт заново: ширина и высота в столбике С
                const sig = `${mode}|${name}|${n}|${why}|${document.documentElement.style.getPropertyValue('--rpg-aw')}`;
                if (dom.sig === sig) return;
                dom.sig = sig;
                const el = dom.plate;
                const esc = (v) => String(v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
                el.className = `_g_plate${mode === 'walk' ? ' _walk _mk_plate _mk_dots' : mode === 'stuck' ? ' _stuck' : mode === 'done' ? ' _done' : ''}`;
                const title = esc(name || T.goal_target);
                if (mode === 'walk') {
                    el.innerHTML = `<div class="_g_t"><b>${T.goal_walk}</b><small>${phone() ? T.goal_walk_touch : T.goal_walk_key}</small></div>`
                        + (phone() ? `<button type="button" class="_g_btn _ghost" data-act="stop">${T.goal_stop}</button>` : '');
                } else if (mode === 'done') {
                    el.innerHTML = `<div class="_g_t"><b>${T.goal_here}</b><small>${name ? T.goal_here_sub(esc(name)) : T.goal_here_sub('')}</small></div>${X}`;
                } else if (mode === 'stuck') {
                    const t = why === 'event' ? [T.goal_event, T.goal_event_sub] : why === 'far' ? [T.goal_far, T.goal_far_sub] : [T.goal_stuck, T.goal_stuck_sub];
                    el.innerHTML = `<div class="_g_t"><b>${t[0]}</b><small>${t[1]}</small></div><button type="button" class="_g_btn _ghost" data-act="go">${T.goal_again}</button>${X}`;
                } else {
                    // Шагов нет, потому что пути нет: говорим почему, а не молчим
                    const sub = n >= 0 ? T.goal_away(n) : why === 'event' ? T.goal_event : why === 'far' ? T.goal_far : '';
                    el.innerHTML = `<div class="_g_t"><b>${title}</b>${sub ? `<small>${sub}</small>` : ''}</div>`
                        + `<button type="button" class="_g_btn" data-act="go">${icon('route')}${T.goal_take}</button><button type="button" class="_g_btn _ghost" data-act="list">${T.goal_list}</button>${X}`;
                }
                // Не помещается в ширину области игры — кнопки под подписью; высота — под рядом ⌨ ⚙, если легла бы на него
                el.classList.toggle('_narrow', el.scrollWidth > el.clientWidth + 1 || el.offsetWidth > (parseFloat(document.documentElement.style.getPropertyValue('--rpg-aw')) || window.innerWidth) - 24);
                place();
            }
            // Высота в столбике С; сообщения на экране — под плашку
            function place() {
                if (!dom || dom.root.style.display === 'none') return;
                // Телефон лёжа: плашка после P — полосой сбоку, и уезжать под неё значило бы лечь на середину игры; на это время метка короче
                const shot = document.getElementById('_shot');
                dom.plate.style.maxWidth = '';
                if (shot && shot.parentElement === document.body && !shot.classList.contains('_out') && shot.classList.contains('_col')) {
                    const r = dom.plate.getBoundingClientRect();
                    const w = Math.floor(2 * (shot.getBoundingClientRect().left - 13 - r.left) - r.width);
                    if (w < r.width && w >= 320) dom.plate.style.maxWidth = `${w}px`;
                }
                // Задевает ряд под ⚙ (телефон лёжа), а слева от него помещается — встаёт там, наверху: под рядом она лежала на герое
                const w = dom.plate.offsetWidth, row = padRow(), left = row ? Math.floor(row.left - 12 - w) : 0;
                const cx = left >= 12 && colMid() + w / 2 > row.left - 12 ? left + w / 2 : 0;
                dom.plate.style.left = cx ? `${cx}px` : '';
                dom.plate.style.top = `${colTop(w, { goal: false, cx })}px`;
                stackCol();
            }
            // Плашка после P встаёт под ⚙, на это же место (setupSceneMarks): пока она на экране, цель — под ней
            window.__rpgGoalPlace = place;
            // Подпись при метке: ставится, только когда текст сменился (замер ширины заставляет страницу пересчитать раскладку)
            function label(text) {
                const lab = dom.lab;
                if (!text) { lab.style.display = 'none'; return false; }
                lab.style.display = '';
                if (dom.labSig !== text) {
                    dom.labSig = text;
                    lab.textContent = text;
                    dom.lw = lab.offsetWidth;
                    dom.lh = lab.offsetHeight;
                }
                return true;
            }
            const at = (node, x, y, extra) => { node.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)${extra || ''}`; };
            const clampTo = (x, y, w, h, R, m = 6) => ({ x: Math.min(Math.max(x, R.left + m), R.right - m - w), y: Math.min(Math.max(y, R.top + m), R.bottom - m - h) });
            // Имя метки — целиком на картинке и не под кнопками угла (лёжа на весь экран): «скрыть» под ним терялась
            const putLabel = (x, y, h, R) => {
                const p = clampTo(x, y, dom.lw, h, R), row = padRow();
                at(dom.lab, row && p.y < row.bottom ? Math.min(p.x, row.left - 8 - dom.lw) : p.x, p.y);
            };
            // Разговор или сцена: картинка важнее метки. talkAt — когда они шли в последний раз
            let talkAt = 0;
            let setAt = 0;         // метку только что поставили: посреди разговора плашка 3 с на виду — нажатие не пропало
            const inTalk = () => { try { return $gameMessage.isBusy() || $gameMap.isEventRunning(); } catch (e) { return false; } };
            function paint() {
                // Метка только на карте и там, где цель: бой, меню и переход её не рисуют; «Скрыть» убирает всё
                const ev = eventOf();
                const onMap = onMapNow();
                if (onMap && !sameMap()) { clear(); return; }
                if (onMap && !ev) { clear(); return; }
                if (hidden() && mode === 'walk') stop('idle');
                // Возвращаем не сразу: между репликами событие на миг стихает, и метка мигала бы. Пока «Иду к цели», плашка остаётся: в ней «Стоп»
                if (inTalk()) talkAt = Date.now();
                const quiet = Date.now() - talkAt > 350;
                const show = onMap && !hidden() && !!ev && !ev._erased && (quiet || mode === 'walk' || Date.now() - setAt < 3000);
                const was = dom.root.style.display !== 'none';
                dom.root.style.display = show ? '' : 'none';
                if (!show) { if (was) stackCol(); return; }
                // Пока её не было, столбик мог сдвинуться
                if (!was) place();
                const canvas = (typeof Graphics !== 'undefined' && (Graphics._canvas || (Graphics._app && Graphics._app.view))) || document.querySelector('canvas');
                // Пока идём, шаги не считаем: плашка их не показывает, а поиск пути на каждой клетке большой карты тормозит телефон
                const stepsNow = () => (mode === 'walk' ? -1 : steps());
                if (!canvas || !quiet) { dom.mark.style.display = dom.disc.style.display = dom.lab.style.display = 'none'; plate(stepsNow()); return; }
                const r = canvas.getBoundingClientRect();
                const k = r.width / Graphics.width;
                const c = goalCell(r, k, $gameMap.tileWidth(), $gameMap.tileHeight(), $gameMap.adjustX(ev._realX), $gameMap.adjustY(ev._realY));
                const n = stepsNow();
                const name = nameless(goal.name) ? '' : goal.name;
                if (c.inside) {
                    dom.disc.style.display = 'none';
                    dom.mark.style.display = '';
                    const has = label(name);
                    const lh = has ? dom.lh : 0;
                    // У верхнего края стрелка переворачивается: стрелка вверх, подпись снизу
                    const flip = c.top - 4 - 34 - 3 - lh < r.top + 4;
                    if (!flip) {
                        at(dom.mark, c.cx - 14, c.top - 4 - 34);
                        if (has) putLabel(c.cx - dom.lw / 2, c.top - 4 - 34 - 3 - lh, lh, r);
                    } else {
                        at(dom.mark, c.cx - 14, c.top + c.h + 4, ' rotate(180deg)');
                        if (has) putLabel(c.cx - dom.lw / 2, c.top + c.h + 4 + 34 + 3, lh, r);
                    }
                    dom.mark.style.transformOrigin = '14px 17px';
                } else {
                    // За кадром: тёмный диск-компас на краю экрана со стрелкой к цели, под ним имя (сколько шагов — в плашке)
                    dom.mark.style.display = 'none';
                    dom.disc.style.display = '';
                    const e = goalEdge(c, 44);
                    at(dom.disc, e.x - 28, e.y - 28);
                    dom.needle.style.transform = `rotate(${e.deg - 90}deg)`;
                    const has = label(name);
                    if (has) {
                        const below = e.y + 28 + 4 + dom.lh < r.bottom - 4 && e.uy < 0.6;
                        putLabel(e.x - dom.lw / 2, below ? e.y + 28 + 4 : e.y - 28 - 4 - dom.lh, dom.lh, r);
                    }
                }
                plate(n);
            }
            function frame() {
                raf = requestAnimationFrame(frame);
                // Под меню ⚙, перемоткой и «Скрыть» игра стоит, и tick их не видит: ходьбу кончаем отсюда
                if (walk && (hidden() || panelOpen())) stop('idle');
                try { paint(); } catch (e) { if (dom) dom.root.style.display = 'none'; }
            }
            // Герой идёт сам: шаг — в Game_Player.moveByInput, когда он стоит и может идти. Родные шаги движка: сообщения, случайные
            // бои и события по пути работают как у человека. Ставим при первом «Отведи меня», уже после плагинов игры
            function hook() {
                if (hooked || typeof Game_Player === 'undefined') return;
                hooked = true;
                const orig = Game_Player.prototype.moveByInput;
                if (typeof orig !== 'function') return;
                Game_Player.prototype.moveByInput = function () {
                    if (walk) {
                        let handled = false;
                        try { handled = tick(this); } catch (e) { stop('idle'); }
                        if (handled) return undefined;
                    }
                    return orig.apply(this, arguments);
                };
            }
            // Любой ввод останавливает: клавиша, крестовина и кнопки экрана (они пишут в состояние Input), касание. Клавиша, которой
            // начали («Отведи меня» в меню — Enter или A геймпада), ещё зажата: считаем вводом только то, что нажато после отпускания
            function gotInput() {
                let any = false;
                try { const st = Input._currentState || {}; any = Object.keys(st).some((n) => st[n]) || !!Input.dir4; } catch (e) { any = false; }
                try { if (typeof TouchInput !== 'undefined' && TouchInput.isPressed()) any = true; } catch (e) { /* без касаний */ }
                if (!any) { walk.armed = true; return false; }
                return walk.armed;
            }
            // Поверх игры открыто окно библиотеки: меню ⚙, подсказки, плёнка перемотки
            const panelOpen = () => {
                try {
                    const rw = document.getElementById('_rewind');
                    const ch = document.getElementById('_cheats');
                    return !!document.querySelector('#_sys_panel._open, #_hints._open') || (!!rw && rw.style.display !== 'none') || (!!ch && ch.style.display !== 'none');
                } catch (e) { return false; }
            };
            function tick(pl) {
                // «Скрыть» (H), окна библиотеки и другая карта: клавиши H, P и Backspace в состояние Input не попадают — человек занят
                // другим или ушёл, идти дальше не надо
                if (hidden() || panelOpen() || $gameMap.mapId() !== walk.map) { stop('idle'); return false; }
                const r = goalWalk(walk, { now: Date.now(), moving: pl.isMoving(), canMove: pl.canMove(), input: gotInput(), pos: { x: pl.x, y: pl.y }, canPass: (d) => pl.canPass(pl.x, pl.y, d) });
                if (r.act === 'step') { (pl.executeMove || pl.moveStraight).call(pl, r.dir); return true; }
                if (r.act === 'wait') return true;
                if (r.act === 'done') { finish(pl); return true; }
                if (r.why === 'blocked' || r.why === 'off') stuckWhy = '';
                stop(r.why === 'blocked' || r.why === 'off' ? 'stuck' : 'idle');
                return false;
            }
            // Пришли: лицом к цели (поворот ничего не запускает) — а «действие» человек нажимает сам
            function finish(pl) {
                try { if (walk.face) pl.setDirection(walk.face); } catch (e) { /* без поворота */ }
                walk = null;
                setMode('done');
                clearTimeout(doneTimer);
                const g = goal;
                doneTimer = setTimeout(() => { if (goal === g && mode === 'done') clear(); }, 6000);
            }
            function setMode(m) {
                mode = m;
                if (!dom) return;
                dom.sig = '';
                // Пока идёт ходьба — прозрачная кнопка на весь экран: касание или щелчок по игре её останавливает (касания по холсту
                // библиотека глотает раньше, чем они дойдут до движка)
                if (m === 'walk' && !dom.catcher) {
                    const b = document.createElement('button');
                    b.type = 'button';
                    b.className = '_g_catch';
                    b.tabIndex = -1;
                    b.setAttribute('aria-label', T.goal_stop);
                    ['pointerdown', 'mousedown', 'touchstart', 'click'].forEach((t) => b.addEventListener(t, (e) => { e.stopPropagation(); if (t === 'pointerdown' || t === 'click') stop('idle'); }, { passive: true }));
                    dom.root.insertBefore(b, dom.plate);
                    dom.catcher = b;
                } else if (m !== 'walk' && dom.catcher) { dom.catcher.remove(); dom.catcher = null; }
            }
            function stop(to) {
                walk = null;
                if (goal && mode === 'walk') setMode(to);
            }
            function start() {
                if (!goal || mode === 'walk' || !onMapNow()) return;
                hook();
                const p = pathNow();
                if (!p) { stuckWhy = whyNot(); setMode('stuck'); return; }
                walk = { map: $gameMap.mapId(), dirs: p.dirs, cells: p.cells, face: p.face, i: 0, armed: false, lastTick: 0, pausedAt: 0, issuedI: -1, issuedAt: 0 };
                if (!p.dirs.length) { finish($gamePlayer); return; }
                setMode('walk');
            }
            // Плитка в ⚙ есть всегда: без метки открывает список «Куда идти», с меткой — «Отведи меня»
            const menuItem = { id: '_sys_walk', icon: 'route', label: T.goal_where, onClick: () => { closeMenu(); if (goal) start(); else if (api.where) api.where(); } };
            const relabel = () => { menuItem.label = goal ? T.goal_take : T.goal_where; renderMenu(); };
            function clear() {
                walk = null;
                goal = null;
                clearTimeout(doneTimer);
                cancelAnimationFrame(raf);
                raf = 0;
                if (dom) { dom.root.remove(); dom = null; stackCol(); }
                mode = 'idle';
                relabel();
            }
            // Поставить метку. false — цели нет на этой карте (ушли, пока читали ответ): метка не нужна
            function set(spec) {
                if (!eventHere(spec) || !onMapNow()) return false;
                clear();
                goal = { map: spec.map, ev: spec.ev, name: spec.name || '' };
                setAt = Date.now();
                route = { key: '', at: 0, steps: -1, why: '' };
                stuckWhy = '';
                build();
                setMode('idle');
                relabel();
                frame();
                return true;
            }
            // where — открыть список «Куда идти» (его ставит setupHints: панель «Подсказок» без вопроса)
            const api = { set, clear, can: eventHere, active: () => !!goal, where: null };
            addMenuItem(menuItem);
            return api;
        }

        // ============================================================================
        // ПОДСКАЗКИ: пункт ⚙. «Спросить игру», памятки автора из папки игры (управление, подсказки, readme), найденные прохождения
        // (ссылки) и своя заметка. На компьютере панель встаёт сбоку и не закрывает игру целиком: она идёт дальше; на телефоне — во весь
        // экран. Данные отдаёт сервер игр (routes/play.js, /hints), только если страница знает адрес (window.__RPG.hints)
        // ============================================================================
        function setupHints() {
            const BASE = window.__RPG && window.__RPG.hints;
            if (!BASE) return;
            const goal = setupGoal();
            let panel = null;
            let noteTimer = 0;
            const get = (rest) => fetch(`${BASE}/${encodeURIComponent(GAME_ID)}${rest || ''}`, { credentials: 'same-origin', cache: 'no-store' })
                .then((res) => { if (!res.ok) throw new Error(String(res.status)); return res.json(); });
            const make = (tag, cls, text) => {
                const el = document.createElement(tag);
                if (cls) el.className = cls;
                if (text !== undefined) el.textContent = text;
                return el;
            };
            function build() {
                const style = document.createElement('style');
                style.textContent = `
                    /* Как меню ⚙ и окна библиотеки (setupUiLook): её шрифты, золото и скругления */
                    /* Место П (._rpg_place, setupPanelPlace): полоса справа той же ширины, что карточка и чит-меню, игра — рядом; телефон
                       стоя — шторка на полэкрана с ручкой. Раньше панель лежала поверх правой трети игры, а на телефоне — во весь экран */
                    #_hints { display: none; -webkit-user-select: text; user-select: text; }
                    #_hints._open { display: flex; }
                    #_hints * { box-sizing: border-box; }
                    #_hints ._h_handle { display: none; flex: none; width: 120px; height: 44px; margin: 0 auto -18px; padding: 0; align-items: flex-start; justify-content: center; border: 0;
                        background: transparent; touch-action: none; cursor: grab; position: relative; z-index: 1; }
                    #_hints ._h_handle::before { margin-top: 10px; }
                    #_hints ._h_handle::before { content: ''; width: 44px; height: 4px; border-radius: 2px; background: var(--mk-gold-line-strong); }
                    @media (orientation: portrait) {
                        #_hints { height: 50dvh; }
                        #_hints._full { height: 100dvh; max-height: none; border-radius: 0; padding-top: env(safe-area-inset-top); }
                        /* Клавиатура в «Спросить игру» или в заметке — шторка над ней во весь видимый экран (высоту ставит visualViewport) */
                        #_hints._kb { max-height: none; border-radius: 0; }
                        #_hints ._h_handle { display: flex; }
                    }
                    #_hints ._h_head { flex: none; display: flex; align-items: center; gap: 10px; padding: 10px 12px 10px 20px; border-bottom: 1px solid var(--mk-hair); min-height: 64px; }
                    /* Заголовок — как у окон библиотеки (.stats-title): Fira Sans 600, светлое золото */
                    #_hints ._h_title { flex: 1; color: var(--mk-gold-light); font: 600 22px/1.1 var(--mk-font); }
                    /* Шаг — «‹ Подсказки» слева в шапке, без рамки и без заголовка */
                    #_hints ._h_hback { flex: 1; min-width: 0; display: inline-flex; align-items: center; gap: 6px; min-height: 44px; padding: 0; border: 0; background: transparent;
                        color: var(--mk-gold-light); font: 600 15px/1.2 var(--mk-font); text-align: left; cursor: pointer; }
                    #_hints ._h_hback span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
                    #_hints ._h_hback svg, #_hints ._h_chev svg { width: 18px; height: 18px; flex: none; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
                    @media (hover: hover) { #_hints ._h_hback:hover { color: var(--mk-text); } }
                    /* Строка-шаг («Все люди 40 ›», «Куда идти ›», «В самой игре ›», файлы): вся строка — переход, «›» в конце */
                    #_hints ._h_row._h_step { display: flex; align-items: center; gap: 10px; min-height: 48px; }
                    #_hints ._h_st { flex: 1; min-width: 0; }
                    #_hints ._h_t2 { display: block; color: var(--mk-text); font-weight: 600; }
                    #_hints ._h_cnt { margin-left: 8px; color: var(--mk-gold); font-weight: 500; }
                    #_hints ._h_chev { display: inline-flex; color: var(--mk-gold); }
                    #_hints ._h_who { padding-bottom: 6px; border-bottom: 1px solid var(--mk-hair); }
                    #_hints ._h_who ._h_t2 { color: var(--mk-gold-light); }
                    #_hints ._h_navs { padding-top: 4px; }
                    #_hints ._h_navs ._h_step { border-bottom: 1px solid var(--mk-gold-wash); border-radius: 0; }
                    /* Имя в ответе «Здесь ещё не говорили» — ссылка к карточке этого человека (только встреченного) */
                    #_hints ._h_wholink { display: inline; padding: 0; border: 0; background: none; color: var(--mk-gold-light); font: inherit; text-decoration: underline;
                        text-underline-offset: 3px; cursor: pointer; }
                    @media (pointer: coarse) { #_hints ._h_wholink { display: inline-flex; align-items: center; min-height: 44px; } }
                    #_hints ._h_back { min-height: 34px; padding: 0 12px; border: 1px solid var(--mk-line-chip); border-radius: var(--mk-radius-sm); background: transparent; color: var(--mk-text);
                        font: 600 13px var(--mk-font); cursor: pointer; }
                    @media (hover: hover) { #_hints ._h_back:hover { border-color: var(--mk-gold); color: var(--mk-gold-light); } }
                    #_hints ._h_back:active { border-color: var(--mk-gold); color: var(--mk-gold-light); }
                    #_hints ._h_body { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; -webkit-overflow-scrolling: touch; padding: 4px 20px max(16px, env(safe-area-inset-bottom)) 20px; }
                    @media (max-height: 500px) and (orientation: landscape) { #_hints ._h_body { padding: 2px 16px 12px; } #_hints ._h_head { min-height: 52px; padding: 4px 12px 4px 16px; } }
                    @media (orientation: portrait) { #_hints ._h_body { padding: 2px 16px max(16px, env(safe-area-inset-bottom)); } }
                    /* Заголовки разделов — кремовые, как в библиотеке: золото только у действий и выбранного */
                    #_hints h3 { margin: 18px 0 6px; color: var(--mk-text); font-size: 14px; font-weight: 600; }
                    /* Строка — как пункт меню ⚙: скруглённая подсветка, без черты слева */
                    #_hints ._h_row { display: block; width: calc(100% + 20px); padding: 9px 10px; margin: 0 -10px; border: 0; border-radius: var(--mk-radius-sm); background: transparent;
                        color: inherit; font: inherit; text-align: left; text-decoration: none; cursor: pointer; overflow-wrap: anywhere; }
                    @media (hover: hover) { #_hints ._h_row:hover { background: var(--mk-gold-fill); } }
                    #_hints ._h_row:active, #_hints ._h_row:focus-visible { background: var(--mk-gold-fill); }
                    #_hints ._h_row:focus-visible { outline: 2px solid var(--mk-gold); outline-offset: -2px; }
                    #_hints ._h_t { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; }
                    #_hints ._h_row:focus-visible ._h_t { display: block; }
                    #_hints ._h_row small { display: block; color: var(--mk-text-dim); font-size: 12px; }
                    #_hints ._h_text { margin: 10px 0 0; white-space: pre-wrap; overflow-wrap: anywhere; font: 13px/1.5 var(--mk-font); }
                    #_hints ._h_md { margin: 10px 0 0; overflow-wrap: anywhere; font: 13px/1.5 var(--mk-font); }
                    #_hints ._h_md h4 { margin: 14px 0 4px; color: var(--mk-text); font-size: 14px; font-weight: 600; }
                    #_hints ._h_md p { margin: 6px 0; }
                    #_hints ._h_md ul, #_hints ._h_md ol { margin: 6px 0; padding-left: 22px; }
                    #_hints ._h_md ul { list-style: square; }
                    #_hints ._h_md ol { list-style: decimal; }
                    #_hints ._h_md li::marker { color: var(--mk-gold); }
                    #_hints ._h_md code { font: 12px ui-monospace, Consolas, monospace; color: var(--mk-gold-light); }
                    #_hints ._h_md pre { margin: 6px 0; padding: 6px 8px; white-space: pre-wrap; border-radius: var(--mk-radius-sm); background: var(--mk-bg-deep); font: 12px ui-monospace, Consolas, monospace; }
                    #_hints ._h_dim { color: var(--mk-text-dim); }
                    #_hints textarea { display: block; width: 100%; min-height: 120px; resize: vertical; padding: 8px 10px; border: 1px solid var(--mk-gold-line); border-radius: var(--mk-radius-sm);
                        background: var(--mk-bg-deep); color: inherit; font: inherit; }
                    #_hints textarea:focus { outline: none; border-color: var(--mk-gold); }
                    #_hints ._h_state { min-height: 1.4em; margin-top: 4px; color: var(--mk-text-dim); font-size: 12px; }
                    /* «В самой игре»: значки у выбора и «Сцена рядом» — над памятками, отчёркнуты от них */
                    #_hints ._h_set { padding-bottom: 14px; border-bottom: 1px solid var(--mk-hair); }
                    #_hints ._h_lab { font-size: 13px; }
                    /* Три уровня — сегментами в одной рамке: выбранный — заливка и золотая черта снизу, как выбранная вкладка */
                    #_hints ._h_seg { display: flex; margin-top: 8px; border: 1px solid var(--mk-gold-line); border-radius: var(--mk-radius-sm); overflow: hidden; }
                    #_hints ._h_seg button { flex: 1 1 0; min-width: 0; min-height: 36px; padding: 0 10px; border: 0; border-left: 1px solid var(--mk-gold-line); background: transparent;
                        color: var(--mk-text-dim); font: 500 13px var(--mk-font); cursor: pointer; transition: background 0.15s, color 0.15s; }
                    #_hints ._h_seg button:first-child { border-left: 0; }
                    #_hints ._h_seg button._on { background: var(--mk-gold-fill); color: var(--mk-gold-light); box-shadow: inset 0 -2px 0 var(--mk-gold); }
                    @media (hover: hover) { #_hints ._h_seg button:not(._on):hover { background: var(--mk-gold-wash); color: var(--mk-text); } }
                    #_hints ._h_seg button:not(._on):active { background: var(--mk-gold-wash); color: var(--mk-text); }
                    #_hints ._h_seg button:focus-visible { outline: 2px solid var(--mk-gold); outline-offset: -2px; }
                    #_hints ._h_sub { display: block; margin-top: 6px; color: var(--mk-text-dim); font-size: 12px; line-height: 1.4; }
                    #_hints ._h_tl { margin-top: 8px; }
                    /* Переключатель — тот же, что в меню ⚙ (_sys_switch): 44×24, золотая рамка */
                    #_hints ._h_tog { display: flex; align-items: center; gap: 12px; width: 100%; margin-top: 14px; padding: 0; border: 0; background: transparent; color: inherit;
                        font: 400 13px/1.45 var(--mk-font); text-align: left; cursor: pointer; }
                    #_hints ._h_tog > span:first-child { flex: 1; }
                    #_hints ._h_sw { position: relative; flex-shrink: 0; width: 44px; height: 24px; border-radius: var(--mk-radius-pill); background: rgba(255,255,255,0.12); border: 1px solid var(--mk-gold-line);
                        transition: background 0.15s, border-color 0.15s; }
                    #_hints ._h_sw::after { content: ''; position: absolute; top: 2px; left: 2px; width: 18px; height: 18px; border-radius: 50%; background: var(--mk-text-dim); transition: transform 0.15s; }
                    #_hints ._h_tog._on ._h_sw { background: var(--mk-gold-dim); border-color: var(--mk-gold); }
                    #_hints ._h_tog._on ._h_sw::after { transform: translateX(20px); background: var(--mk-gold-light); }
                    #_hints ._h_tog:focus-visible { outline: none; }
                    #_hints ._h_tog:focus-visible ._h_sw { outline: 2px solid var(--mk-gold); outline-offset: 2px; }
                    /* «Спросить игру»: поле нижней чертой, отправить — квадратной кнопкой; ответ — с золотой чертой слева, источники — номерами */
                    #_hints ._h_ask { padding-bottom: 14px; border-bottom: 1px solid var(--mk-hair); }
                    #_hints ._h_askf { display: flex; align-items: center; gap: 8px; }
                    #_hints ._h_in { flex: 1; min-width: 0; padding: 8px 0; border: 0; border-bottom: 1px solid var(--mk-gold-line); border-radius: 0; background: transparent;
                        color: var(--mk-text); font: 14px/1.4 var(--mk-font); }
                    #_hints ._h_in::placeholder { color: var(--mk-text-dim); }
                    #_hints ._h_in:focus { outline: none; border-bottom-color: var(--mk-gold); }
                    #_hints ._h_go { flex-shrink: 0; display: inline-flex; align-items: center; justify-content: center; width: 40px; height: 40px; padding: 0;
                        border: 1px solid var(--mk-gold); border-radius: var(--mk-radius-sm); background: var(--mk-gold-fill); color: var(--mk-gold-light); cursor: pointer; }
                    @media (pointer: coarse) { #_hints ._h_go { width: 44px; height: 44px; } #_hints ._h_back { min-height: 44px; } }
                    #_hints ._h_go svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
                    #_hints ._h_go:disabled { opacity: 0.5; cursor: default; }
                    #_hints ._h_go:focus-visible { outline: 2px solid var(--mk-gold); outline-offset: 2px; }
                    #_hints ._h_askr { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; margin-top: 10px; }
                    #_hints ._h_ans:empty { display: none; }
                    /* «Куда идти» (плитка ⚙ и чит-меню): та же панель без вопроса и кнопок — только бесплатный список */
                    #_hints._where ._h_ask > :not(._h_ans) { display: none; }
                    #_hints._where ._h_ask { padding-bottom: 0; border-bottom: 0; }
                    #_hints._where ._h_ans { margin-top: 14px; }
                    #_hints ._h_ans { margin-top: 10px; font-size: 13px; line-height: 1.5; }
                    #_hints ._h_said { margin: 0 0 6px; padding: 2px 0 2px 10px; border-left: 2px solid var(--mk-gold); color: var(--mk-text); overflow-wrap: anywhere; }
                    #_hints ._h_ans ._h_lab { margin: 8px 0 2px; color: var(--mk-gold-light); }
                    #_hints ._h_src { padding: 5px 0 5px 10px; border-left: 1px solid var(--mk-gold-line); overflow-wrap: anywhere; }
                    #_hints ._h_src b { margin-right: 8px; color: var(--mk-gold); font-weight: 400; font-variant-numeric: tabular-nums; }
                    #_hints ._h_src small { display: block; color: var(--mk-text-dim); font-size: 12px; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; line-clamp: 3; overflow: hidden; }
                    #_hints ._h_src ._h_new { display: inline; margin-left: 8px; color: var(--mk-gold); font-size: 12px; }
                    #_hints ._h_ans ._h_back { margin-top: 6px; }
                    @media (pointer: coarse) { #_hints ._h_seg button, #_hints ._h_tog { min-height: 44px; } }
                    @media (prefers-reduced-motion: reduce) { #_hints ._h_seg button, #_hints ._h_sw, #_hints ._h_sw::after { transition: none; } }
                `;
                document.head.appendChild(style);
                panel = make('div', '_rpg_place');
                panel.id = '_hints';
                panel.setAttribute('role', 'dialog');
                panel.setAttribute('aria-label', T.hints);
                handle = make('button', '_h_handle');
                handle.type = 'button';
                // Ручка: вниз — закрыть, вверх — во весь экран (игру тогда не трогаем: её всё равно не видно)
                sheetDrag(handle, panel, closeHints, (full) => {
                    setFull(full === null ? !panel.classList.contains('_full') : full);
                    sizeUp();
                });
                setFull(false);
                head = make('div', '_h_head');
                // Закрыть — общей круглой кнопкой со значком (_mk_x), как у перемотки
                xBtn = make('button', '_h_x _mk_x');
                xBtn.innerHTML = icon('close');
                xBtn.type = 'button';
                xBtn.setAttribute('aria-label', T.close);
                xBtn.addEventListener('click', closeHints);
                slot = make('div', '_rpg_slot');
                panel.append(handle, head, slot, make('div', '_h_body'));
                setHead('', T.hints);
                if (typeof ResizeObserver === 'function') new ResizeObserver(() => sizeUp()).observe(panel);
                if (window.visualViewport) window.visualViewport.addEventListener('resize', onKeyboard);
                // Клавиши, пока курсор в заметке или читают файл, — не игре: стрелки и пробел иначе ходили бы по карте. Нажатия с
                // самой панели до игры не доходят; P, H и Backspace наши слушатели и так пропускают из полей ввода
                ['keydown', 'keyup', 'keypress', 'pointerdown', 'mousedown', 'touchstart', 'touchmove', 'wheel', 'contextmenu'].forEach((t) => panel.addEventListener(t, (e) => {
                    e.stopPropagation();
                }, { passive: true }));
                // Мышь по кнопкам и переключателям не забирает фокус у игры (как у плашки после P): иначе стрелки больше не вели героя, а
                // пробел, которым листают реплики, нажимал бы переключатель снова. Поля и чтение файла — как были, Tab — тоже
                if (!TOUCH_FIRST) panel.addEventListener('mousedown', (e) => { if (e.button === 0 && e.target.closest && e.target.closest('button')) e.preventDefault(); });
                document.body.appendChild(panel);
                // Esc — шаг назад, с первого экрана — выход (на телефоне с клавиатурой, на компьютере удобнее ×). Ловим раньше игры:
                // иначе Esc откроет меню игры
                window.addEventListener('keydown', (e) => {
                    if (e.key !== 'Escape' || !panel.classList.contains('_open') || panel.style.display === 'none') return;
                    // Esc в поле подписи плашки после P (она в слоте панели) — отмена подписи, панель остаётся
                    if (e.target && e.target.closest && e.target.closest('#_shot')) return;
                    e.preventDefault();
                    e.stopImmediatePropagation();
                    const l = lock();
                    if (l) l.back(); else shutHints();
                }, true);
            }
            const body = () => panel.querySelector('._h_body');
            const lock = () => window.__rpgPanel || null;
            let handle = null;
            // Ручка нажатием раскрывает шторку и сворачивает: подпись для чтения с экрана — что она сделает
            const setFull = (on) => { panel.classList.toggle('_full', on); handle.setAttribute('aria-label', on ? T.sheet_less : T.sheet_more); };
            let head = null;
            let xBtn = null;
            let slot = null;
            let mode = '';         // main — первый экран, where — «Куда идти» первым экраном, step — шаг (файл, «Куда идти», «В самой игре»)
            // Шапка: на первом экране — заголовок, на шаге — «‹ Подсказки» (куда вернёт) без заголовка
            function setHead(back, title) {
                head.textContent = '';
                if (back) {
                    const b = make('button', '_h_hback');
                    b.type = 'button';
                    b.innerHTML = icon('prev');
                    b.append(make('span', '', back));
                    b.addEventListener('click', () => { const l = lock(); if (l) l.back(); else renderMain(); });
                    head.append(b);
                } else head.append(make('div', '_h_title', title || T.hints));
                head.append(xBtn);
            }
            const showPanel = () => { panel.style.display = ''; sizeUp(); };
            const hidePanel = () => { panel.style.display = 'none'; };
            // Высота шторки — замку места П: на полэкрана игра поднимается к верху; во весь экран (и с клавиатурой) игру не трогаем
            function sizeUp() {
                const l = lock();
                // Ручку тянут (sheetDrag ведёт высоту сам) — ещё не высота: место П помнит самую большую, и игра осталась бы крошечной
                if (!l || !panel.classList.contains('_open') || panel.style.display === 'none' || !l.sheet() || panel.classList.contains('_kb') || panel.style.height) return;
                const own = l.has('hints-step') ? 'hints-step' : 'hints';
                l.size(own, panel.classList.contains('_full') ? 0 : panel.getBoundingClientRect().height);
            }
            function onKeyboard() {
                const vv = window.visualViewport;
                const l = lock();
                const kb = vv ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) : 0;
                const shown = !!panel && panel.classList.contains('_open') && panel.style.display !== 'none';
                const on = shown && !!l && l.sheet() && kb > 80 && panel.contains(document.activeElement);
                panel.classList.toggle('_kb', on);
                // Закрытая или спрятанная под шагом молчит: клавиатура сейчас у другой панели, и она говорит о ней сама
                if (shown && l && l.cover) l.cover(on);
                panel.style.bottom = on ? `${kb}px` : '';
                panel.style.height = on ? `${Math.round(vv.height)}px` : '';
            }
            // Шаг в той же панели: файл автора, «Куда идти», «В самой игре». «‹ Подсказки», Escape и «назад» — к первому экрану
            function step(label, fill) {
                const l = lock();
                if (l) l.open({ owner: 'hints-step', label, slot, leave: () => { panel.classList.remove('_where'); }, hide: hidePanel, show: showPanel }, { step: true });
                showPanel();
                mode = 'step';
                setHead(l ? l.backOf('hints-step') : T.hints_back);
                const b = body();
                b.textContent = '';
                b.scrollTop = 0;
                fill(b);
            }
            // Строка-шаг: название (и число), под ним тихо — что там; «›» в конце
            const stepRow = (title, sub, go, count) => {
                const r = make('button', '_h_row _h_step');
                r.type = 'button';
                const t = make('span', '_h_st');
                const tt = make('span', '_h_t2', title);
                if (count !== undefined) tt.append(make('span', '_h_cnt', String(count)));
                t.append(tt);
                if (sub) t.append(make('small', '', sub));
                const ch = make('span', '_h_chev');
                ch.innerHTML = icon('next');
                r.append(t, ch);
                r.addEventListener('click', go);
                return r;
            };
            // «Кто здесь» — первым блоком (setupWhois, мост __rpgWhois): лица того, кто говорит сейчас, и встреченных с событием на
            // этой карте, сколько влезает в одну строку; ниже — «Все люди 40 ›» к списку. Никого — лиц нет; людей у игры нет — нет и блока
            let hereNow = null;    // считаем при открытии: «новая» не пропадает, пока ходят по шагам
            function whoBlock() {
                const W = window.__rpgWhois;
                if (!W) return null;
                const box = make('div', '_h_who');
                W.load().then(() => {
                    if (!box.isConnected) return;
                    const avail = body().clientWidth - (parseFloat(getComputedStyle(body()).paddingLeft) || 0) * 2;
                    const gap = avail < 380 ? 8 : 10;
                    const max = Math.max(3, Math.min(5, Math.floor((avail + gap) / (64 + gap))));
                    if (!hereNow) hereNow = W.here(max);
                    const faces = hereNow.slice(0, max);
                    if (faces.length) {
                        const row = make('div', '_w_here');
                        row.style.gap = `${gap}px`;
                        faces.forEach((x) => row.append(W.hereFace(x)));
                        box.append(make('h3', '', T.whois_here), row);
                    }
                    const n = W.counts();
                    if (n > 0) box.append(stepRow(W.noSpoil() ? T.whois_met_title : T.whois_all_link, '', () => W.openList(), n));
                    else if (!faces.length) box.remove();
                    sizeUp();
                });
                return box;
            }
            function openWhereStep() {
                step(T.where_title, (b) => {
                    panel.classList.add('_where');
                    b.append(askBlock());
                    askWhere();
                });
            }
            function openIngame() { step(T.hints_ingame, (b) => b.append(settingsBlock())); }
            // Что показывать в самой игре — на эту игру, в этом браузере (gameSettings): значки у вариантов выбора тремя
            // уровнями и «Сцена рядом». Подпись под уровнями говорит, что значит выбранный: «Все» немного раскрывают сюжет
            function settingsBlock() {
                const box = make('div', '_h_set');
                const seg = make('div', '_h_seg');
                seg.setAttribute('role', 'radiogroup');
                seg.setAttribute('aria-label', T.badges_label);
                const sub = make('small', '_h_sub');
                const paintSeg = () => {
                    const level = badgeLevel();
                    for (const b of seg.children) {
                        const on = b.dataset.level === level;
                        b.classList.toggle('_on', on);
                        b.setAttribute('aria-checked', String(on));
                    }
                    // Подпись к сердцу — от сервера, только если в этой игре оно есть
                    sub.textContent = level !== 'off' && hintState.heartHint ? `${T.badges_hint[level]}. ${hintState.heartHint}` : T.badges_hint[level];
                };
                for (const level of ['off', 'danger', 'all']) {
                    const b = make('button', '', T.badges[level]);
                    b.type = 'button';
                    b.dataset.level = level;
                    b.setAttribute('role', 'radio');
                    b.addEventListener('click', () => { gameSettings.set('choiceBadges', level); paintSeg(); redrawBadges(); });
                    seg.append(b);
                }
                paintSeg();
                const near = make('button', '_h_tog');
                near.type = 'button';
                near.setAttribute('role', 'switch');
                near.append(make('span', '', T.near_label), make('span', '_h_sw'));
                const paintNear = () => {
                    const on = gameSettings.get('sceneNear') === true;
                    near.classList.toggle('_on', on);
                    near.setAttribute('aria-checked', String(on));
                };
                near.addEventListener('click', () => { gameSettings.set('sceneNear', gameSettings.get('sceneNear') !== true); paintNear(); });
                paintNear();
                box.append(make('h3', '', T.hints_ingame), make('div', '_h_lab', T.badges_label), seg, sub, near, make('small', '_h_sub', T.near_hint));
                // Нажатие на имя (окно имени, подпись первой строкой) или лицо реплики открывает карточку «Кто есть кто» (setupWhois) — по
                // умолчанию включено; кому мешает, выключает здесь
                if (typeof window !== 'undefined' && window.__rpgWhois) {
                    const tap = make('button', '_h_tog');
                    tap.type = 'button';
                    tap.setAttribute('role', 'switch');
                    tap.append(make('span', '', T.whois_tap_set), make('span', '_h_sw'));
                    const paintTap = () => {
                        const on = gameSettings.get('nameTap') !== false;
                        tap.classList.toggle('_on', on);
                        tap.setAttribute('aria-checked', String(on));
                    };
                    tap.addEventListener('click', () => { gameSettings.set('nameTap', gameSettings.get('nameTap') === false); paintTap(); });
                    paintTap();
                    box.append(tap);
                }
                return box;
            }
            // «Спросить игру» (сервер: services/ask.js через /hints/…/ask) — в начале панели: вопрос, «Что делать дальше?» по живой игре
            // (карта, где стоит герой, переключатели, числа, сумка, отряд, последние реплики; цена — на кнопке), ответ с местом, откуда он
            // взят. По умолчанию — только увиденное («Можно спойлеры» выключено и не запоминается). Нейросети нет или человеку нельзя — поиск
            // по тексту игры. Блок один на панель: перерисовка списка его не сбрасывает
            let askEl = null;
            let askPrice = null;
            let askWhere = null;
            function askBlock() {
                if (askEl) return askEl;
                // Ответ — на языке панели. Внутри блока, а не рядом с settingsBlock: тесты вырезают его кусок без UI_TEXT
                const askLang = ['ru', 'en', 'de'].find((k) => UI_TEXT[k] === T) || 'en';
                const box = make('div', '_h_ask');
                const form = make('form', '_h_askf');
                const input = make('input', '_h_in');
                input.type = 'text';
                input.maxLength = 300;
                input.placeholder = T.ask_ph;
                input.enterKeyHint = 'send';
                input.setAttribute('aria-label', T.ask_title);
                const go = make('button', '_h_go');
                go.type = 'submit';
                go.innerHTML = icon('next');
                go.setAttribute('aria-label', T.ask_send);
                form.append(input, go);
                const row = make('div', '_h_askr');
                const stuck = make('button', '_h_back', T.ask_next);
                stuck.type = 'button';
                // Бесплатный список выходов — строкой-шагом «Куда идти ›» под блоком (render): платить за него не надо, ключ не нужен
                let spoil = false;
                const tog = make('button', '_h_tog');
                tog.type = 'button';
                tog.setAttribute('role', 'switch');
                tog.append(make('span', '', T.ask_spoil), make('span', '_h_sw'));
                const paintTog = () => { tog.classList.toggle('_on', spoil); tog.setAttribute('aria-checked', String(spoil)); };
                tog.addEventListener('click', () => { spoil = !spoil; paintTog(); });
                paintTog();
                row.append(stuck);
                const note = make('small', '_h_sub');
                const out = make('div', '_h_ans');
                out.setAttribute('aria-live', 'polite');
                box.append(make('h3', '', T.ask_title), form, row, note, out, tog);
                const paintNote = () => {
                    const pr = askPrice;
                    if (!pr) { note.textContent = ''; return; }
                    box.hidden = pr.reason === 'no-data';
                    // Ключ задают в «Настройках» — это владельцу; остальным (window.__RPG.who) — что ответы словами не включены
                    const why = pr.reason === 'no-engine' && window.__RPG && window.__RPG.who ? 'ask-off' : pr.reason;
                    if (!pr.allowed) note.textContent = T.ask_why[why] || T.ask_why['no-engine'];
                    else if (pr.owner) note.textContent = pr.usd ? T.ask_price(pr.usd[pr.peak ? 1 : 0]) : '';
                    else note.textContent = T.ask_people(pr.capLeft || 0);
                    // Цена «дальше» — на самой кнопке, владельцу; людям платит он
                    stuck.textContent = pr.allowed && pr.owner && pr.next ? T.ask_next_price(pr.next[pr.peak ? 1 : 0]) : T.ask_next;
                    input.placeholder = pr.allowed ? T.ask_ph : T.ask_search_ph;
                };
                get('/ask').then((pr) => { askPrice = pr; paintNote(); }).catch(() => {});
                // Своё прямо сейчас: «Старик уже договорил» сейв не знает, если с тех пор не сохранялись. Свои переключатели — всей игры:
                // по ним сервер видит и страницы событий на других картах
                const liveMap = () => { try { return $gameMap.mapId(); } catch (e) { return 0; } };
                const liveSelf = () => {
                    try {
                        const d = ($gameSelfSwitches && $gameSelfSwitches._data) || {};
                        return Object.keys(d).filter((k) => d[k]).slice(0, 3000);
                    } catch (e) { return []; }
                };
                // Живое состояние для «Что делать дальше?»: включённые переключатели, числа, сумка, где стоит герой, отряд и последние
                // реплики (их же помнит перемотка, lines). Движка нет — null: сервер возьмёт сейв
                const liveState = () => {
                    if (typeof $gameSwitches === 'undefined' || !$gameSwitches || !Array.isArray($gameSwitches._data)) return null;
                    const st = { sw: [], vars: [], items: [], lines: lines.slice(-12).map((l) => l.label).filter(Boolean) };
                    const sw = $gameSwitches._data;
                    for (let i = 1; i < sw.length && st.sw.length < 3000; i++) if (sw[i]) st.sw.push(i);
                    try {
                        const v = $gameVariables._data || [];
                        for (let i = 1; i < v.length && st.vars.length < 3000; i++) if (typeof v[i] === 'number' && v[i]) st.vars.push([i, v[i]]);
                    } catch (e) { /* без чисел */ }
                    try { const it = $gameParty._items || {}; for (const k of Object.keys(it).slice(0, 3000)) if (it[k] > 0) st.items.push([Number(k), it[k]]); } catch (e) { /* без сумки */ }
                    try { st.x = $gamePlayer.x; st.y = $gamePlayer.y; } catch (e) { /* без места */ }
                    try { st.party = $gameParty.members().slice(0, 8).map((a) => ({ name: plainText(a.name()), level: a.level })); st.gold = $gameParty.gold(); } catch (e) { /* без отряда */ }
                    return st;
                };
                const label = (x) => { const f = T.ask_src[x.kind]; return (f ? f(x) : '') || x.place || x.event || x.title || ''; };
                // «Показать»: метка над целью в игре (setupGoal). Только у строк, что панель и так показывает, и только если цель на
                // этой карте: ответ мог остаться с другой
                // named — имя цели стоит в этой же строке (выходы, люди): на кнопке его не повторяем, только для чтения с экрана
                const goBtn = (row, spec, { named = false } = {}) => {
                    if (!goal.can(spec)) return;
                    btns++;
                    const full = spec.name && !/^(?:EV)?\d+$/i.test(spec.name) ? T.goal_show_name(spec.name) : T.goal_show;
                    const b = make('button', '_h_back', named ? T.goal_show : full);
                    if (named) b.setAttribute('aria-label', full);
                    b.type = 'button';
                    b.style.display = 'block';
                    b.addEventListener('click', () => { if (goal.set(spec)) closeHints(); });
                    row.append(b);
                };
                const row2 = (text, sub, cls) => {
                    const r = make('div', '_h_src', text);
                    if (sub) r.append(make('small', cls || '', sub));
                    return r;
                };
                let busy = false;
                let whereMode = false;   // список «Куда идти»: пустые случаи объясняются по-своему
                let btns = 0;            // сколько кнопок «Показать» дал последний ответ
                const idle = () => { busy = false; go.disabled = false; stuck.disabled = false; };
                function show(d, body) {
                    out.textContent = '';
                    btns = 0;
                    if (d.reason === 'no-place') { out.append(make('p', '_h_dim', T.ask_noplace)); return; }
                    if (d.found) out.append(make('p', '_h_said', d.answer));
                    const st = d.stuck;
                    if (st && !d.found) {
                        if (st.exits && st.exits.length) {
                            out.append(make('div', '_h_lab', T.ask_exits));
                            for (const x of st.exits) { const r = row2(x.name); if (!x.visited) r.append(make('small', '_h_new', T.ask_new)); goBtn(r, { map: body.stuck && body.stuck.mapId, ev: x.ev, name: x.name }, { named: true }); out.append(r); }
                        }
                        if (st.todo && st.todo.length) {
                            out.append(make('div', '_h_lab', T.ask_todo));
                            for (const x of st.todo) {
                                // Говорит встреченный (сервер: pid) — его имя ведёт к карточке, шагом «‹ Подсказки»
                                const W = window.__rpgWhois;
                                const r = make('div', '_h_src');
                                if (x.pid && W) {
                                    const a = make('button', '_h_wholink', x.event || T.ask_someone);
                                    a.type = 'button';
                                    a.addEventListener('click', () => W.openCard(String(x.pid), 'hints'));
                                    r.append(a);
                                } else r.append(document.createTextNode(x.event || T.ask_someone));
                                if (x.line) r.append(make('small', '', x.line));
                                goBtn(r, { map: body.stuck && body.stuck.mapId, ev: x.ev, name: x.event }, { named: true });
                                out.append(r);
                            }
                        }
                        if (st.scenes) out.append(make('p', '_h_dim', T.ask_scenes(st.scenes)));
                        if (!(st.exits || []).length && !(st.todo || []).length && !st.scenes) out.append(make('p', '_h_dim', whereMode ? T.where_nothing : T.ask_nothing));
                    } else if (!d.found) {
                        if (d.search && d.search.length) out.append(make('div', '_h_lab', T.ask_search));
                        else out.append(make('p', '_h_dim', body.spoilers ? T.ask_none_all : T.ask_none));
                    }
                    for (const x of (d.found ? d.sources : st ? [] : d.search) || []) {
                        const r = make('div', '_h_src');
                        r.append(make('b', '', String(x.n)), document.createTextNode(label(x)));
                        if (x.text) r.append(make('small', '', x.text));
                        for (const g of x.go || []) goBtn(r, { map: body.stuck && body.stuck.mapId, ev: g.ev, name: g.name });
                        if (x.at && x.kind === 'event' && (!x.spoiler || body.spoilers)) goBtn(r, { map: x.at.map, ev: x.at.ev, name: x.event });
                        out.append(r);
                    }
                    if (whereMode && !btns && st && ((st.exits || []).length || (st.todo || []).length)) out.append(make('p', '_h_dim', T.where_nobtn));
                    const more = d.more;
                    if (more && (more.game || more.guide) && !body.spoilers) {
                        out.append(make('p', '_h_dim', T.ask_more(more.game, more.guide)));
                        const b = make('button', '_h_back', T.ask_more_go);
                        b.type = 'button';
                        b.addEventListener('click', () => { spoil = true; paintTog(); send(body); });
                        out.append(b);
                    }
                }
                // Ответ ниже края шторки — поле вопроса под шапку, ответ сразу под ним: иначе кажется, что кнопка не сработала. Помещается —
                // не двигаем; «Куда идти» своим экраном — сам список, он и так сверху
                const reveal = () => {
                    const b = panel && body();
                    if (whereMode || !b || !b.contains(out)) return;
                    const view = b.getBoundingClientRect(), r = out.getBoundingClientRect();
                    const to = Math.round(b.scrollTop + form.getBoundingClientRect().top - view.top - 8);
                    if (r.top >= view.top && (r.bottom <= view.bottom || to <= b.scrollTop)) return;
                    const calm = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
                    b.scrollTo({ top: to, behavior: calm ? 'auto' : 'smooth' });
                };
                function send(body, search) {
                    if (busy) return;
                    busy = true;
                    go.disabled = true;
                    stuck.disabled = true;
                    out.textContent = '';
                    out.append(make('p', '_h_dim', T.ask_busy));
                    reveal();
                    const bySearch = !!search || !!(askPrice && !askPrice.allowed);
                    const sent = { ...body, lang: askLang, spoilers: spoil, ...(bySearch ? { search: true } : {}) };
                    fetch(`${BASE}/${encodeURIComponent(GAME_ID)}/ask`, { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(sent) })
                        .then((res) => res.json().catch(() => null).then((d) => ({ res, d })))
                        .then(({ res, d }) => {
                            idle();
                            // Нельзя (выключили, кончился день) — дальше поиском, и сразу поиском на тот же вопрос
                            if ((res.status === 403 || res.status === 429) && !bySearch && d && d.reason) { askPrice = { allowed: false, reason: d.reason }; paintNote(); send(body, true); return; }
                            if (res.status === 202) { out.textContent = ''; out.append(make('p', '_h_dim', T.ask_building)); reveal(); return; }
                            if (!res.ok || !d) throw new Error(String(res.status));
                            show(d, sent);
                            reveal();
                        })
                        .catch(() => { idle(); out.textContent = ''; out.append(make('p', '_h_dim', T.ask_failed)); reveal(); });
                }
                const stuckBody = () => {
                    const live = liveState();
                    return { stuck: { mapId: liveMap(), self: liveSelf(), ...(live ? { live } : {}) } };
                };
                // Телефон: клавиатура закрывала бы ответ. Уехала — шторка снова ниже, и ответ мог уйти под её край
                const hideKeys = () => { if (!TOUCH_FIRST) return; input.blur(); setTimeout(reveal, 400); };
                form.addEventListener('submit', (e) => { e.preventDefault(); const q = input.value.trim(); if (!q) return; whereMode = false; send({ q }); hideKeys(); });
                stuck.addEventListener('click', () => { whereMode = false; send(stuckBody()); });
                // Тот же запрос «Что делать дальше?», но search: true — без нейросети, цена 0; выходы приходят и когда ключ есть
                askWhere = () => {
                    whereMode = true;
                    out.textContent = '';
                    if (!onMapNow()) { out.append(make('p', '_h_dim', T.where_notmap)); return; }
                    send(stuckBody(), true);
                };
                input.addEventListener('focus', () => { try { if (typeof Input !== 'undefined' && Input.clear) Input.clear(); } catch (e) { /* без сброса */ } });
                askEl = box;
                return box;
            }
            // × — в игру: всё в месте П сразу (и карточку, открытую шагом поверх)
            function closeHints() {
                const l = lock();
                if (l && (l.has('hints') || l.has('hints-step'))) l.close();
                else shutHints();
            }
            // Спрятать панель; место снимает замок (его leave — эта функция)
            function shutHints() {
                // Закрыли раньше, чем сработал таймер, — правка не пропадает
                if (noteTimer && noteArea) saveNote(noteArea, noteState);
                clearTimeout(noteTimer);
                hereNow = null;
                mode = '';
                if (panel) {
                    panel.classList.remove('_open', '_where', '_kb');
                    setFull(false);
                    panel.style.display = panel.style.bottom = panel.style.height = '';
                }
            }
            // Минимум Markdown без разметки на экране: заголовки, списки, жирный, `код`, ссылки текстом. Всё строится через
            // textContent и createElement: HTML из файла автора в страницу не попадает
            function mdInline(host, src) {
                const clean = src.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/<[^>\n]*>/g, '');
                clean.split(/(\*\*[^*]+\*\*|__[^_]+__|`[^`]+`)/).forEach((part) => {
                    if (!part) return;
                    if (/^(\*\*|__)[\s\S]+\1$/.test(part)) { const b = make('strong'); mdInline(b, part.slice(2, -2)); host.append(b); }
                    else if (/^`[\s\S]+`$/.test(part)) host.append(make('code', '', part.slice(1, -1)));
                    else host.append(document.createTextNode(part));
                });
            }
            function mdRender(text) {
                const root = make('div', '_h_md');
                let list = null;
                let fence = null;
                let para = null;
                for (const line of text.split('\n')) {
                    if (/^\s*```/.test(line)) {
                        if (fence) { root.append(fence); fence = null; } else { fence = make('pre', '', ''); list = null; para = null; }
                        continue;
                    }
                    if (fence) { fence.textContent += (fence.textContent ? '\n' : '') + line; continue; }
                    const head = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
                    const item = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line);
                    if (head) { list = null; para = null; const h = make('h4'); mdInline(h, head[1]); root.append(h); } else if (item) {
                        const kind = /^\s*\d/.test(line) ? 'ol' : 'ul';
                        if (!list || list.tagName.toLowerCase() !== kind) { list = make(kind); root.append(list); }
                        para = null;
                        const li = make('li');
                        mdInline(li, item[1]);
                        list.append(li);
                    } else if (/^\s*$/.test(line) || /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { list = null; para = null; } else {
                        list = null;
                        if (!para) { para = make('p'); root.append(para); } else para.append(document.createElement('br'));
                        mdInline(para, line.replace(/^\s*>\s?/, ''));
                    }
                }
                if (fence) root.append(fence);
                return root;
            }
            // Перевод памяток автора (сервер: services/docTl.js через /hints/…/doc-tl): владельцу под «От автора» — кнопка с ценой
            // (платит он, один раз на текст файла), остальным кнопки нет, а готовый перевод открывается в самом файле
            const tlLang = () => ['ru', 'en', 'de'].find((k) => UI_TEXT[k] === T) || 'en';
            function docTlBox() {
                const box = make('div', '_h_tl');
                const paint = (st) => {
                    box.textContent = '';
                    if (st.state === 'running') {
                        box.append(make('small', '_h_sub', T.dtl_running(st.done, st.total)));
                        setTimeout(() => refresh(false), 3000);
                        return;
                    }
                    if (!st.price) return;
                    const go = make('button', '_h_back', T.dtl_go(st.price.usd));
                    go.type = 'button';
                    go.addEventListener('click', () => {
                        go.disabled = true;
                        fetch(`${BASE}/${encodeURIComponent(GAME_ID)}/doc-tl`, {
                            method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lang: tlLang() }),
                        }).then((res) => res.json().then((j) => ({ ok: res.ok, j }))).then(({ ok, j }) => {
                            if (ok) { paint(j); return; }
                            go.disabled = false;
                            box.append(make('small', '_h_sub', T.dtl_why[j.reason] || T.hints_failed));
                        }).catch(() => { go.disabled = false; box.append(make('small', '_h_sub', T.hints_failed)); });
                    });
                    box.append(go, make('small', '_h_sub', T.dtl_hint));
                    if (st.error) box.append(make('small', '_h_sub', T.dtl_why[st.error] || ''));
                };
                // Первый раз — до того, как блок встал на страницу; дальше — пока он на ней (панель перерисовали — опрос кончился)
                const refresh = (first) => {
                    if (!first && !box.isConnected) return;
                    get(`/doc-tl?lang=${tlLang()}`).then(paint).catch(() => {});
                };
                refresh(true);
                return box;
            }
            // Файл автора — шагом «‹ Подсказки»: заголовок — имя файла первой строкой
            function showDoc(file) { step(file.name, (b) => docInto(b, file)); }
            function docInto(b, file) {
                const head = make('div', '');
                const host = make('div', '', '');
                host.append(make('div', '_h_text _h_dim', T.marks_loading));
                b.append(make('h3', '', file.name), head, host);
                const put = (src) => {
                    host.textContent = '';
                    host.append(/\.md$/i.test(file.name) ? mdRender(src) : make('div', '_h_text', src));
                };
                get(`/doc?f=${encodeURIComponent(file.rel)}&lang=${tlLang()}`).then((doc) => {
                    if (!doc.tl) { put(doc.text); return; }
                    // Есть перевод — он первым; «Оригинал» рядом: в нём то, чего перевод не передал
                    const seg = make('div', '_h_seg');
                    seg.setAttribute('role', 'radiogroup');
                    const sub = make('small', '_h_sub', T.dtl_note(doc.tl.skipped, doc.tl.cut));
                    const show = (tlOn) => {
                        for (const x of seg.children) { const on = (x.dataset.v === 'tl') === tlOn; x.classList.toggle('_on', on); x.setAttribute('aria-checked', String(on)); }
                        sub.style.display = tlOn ? '' : 'none';
                        put(tlOn ? doc.tl.text : doc.text);
                    };
                    for (const [v, label] of [['tl', T.dtl_tl], ['orig', T.dtl_orig]]) {
                        const x = make('button', '', label);
                        x.type = 'button';
                        x.dataset.v = v;
                        x.setAttribute('role', 'radio');
                        x.addEventListener('click', () => show(v === 'tl'));
                        seg.append(x);
                    }
                    head.append(seg, sub);
                    show(true);
                })
                    .catch(() => { host.textContent = T.hints_doc_failed; });
            }
            function saveNote(area, state) {
                clearTimeout(noteTimer);
                noteTimer = 0;
                return fetch(`${BASE}/${encodeURIComponent(GAME_ID)}/note`, {
                    method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ note: area.value }),
                }).then((res) => { state.textContent = res.ok ? T.hints_saved : T.hints_save_failed; }).catch(() => { state.textContent = T.hints_save_failed; });
            }
            let last = null;
            let noteArea = null;
            // Ушли из игры раньше таймера записи (кнопкой или закрыли вкладку) — правка заметки не пропадает
            const flushNote = () => { if (noteTimer && noteArea) return saveNote(noteArea, noteState); return undefined; };
            leaveHooks.push(flushNote);
            window.addEventListener('pagehide', flushNote);
            let noteState = null;
            // Ответ сервера пришёл: первый экран — заново, если человек ещё на нём (ушёл шагом — дорисуется при возврате)
            let failed = false;
            function render(data) {
                last = data;
                failed = false;
                if (mode === 'main') renderMain();
            }
            // Первый экран: «Кто здесь» и «Все люди ›»; «Спросить игру» с «Что делать дальше?» и «Ответы со спойлерами»; «Куда идти ›»
            // и «В самой игре ›» — строками-шагами; файлы автора, прохождения и своя заметка. Было около 15 управлений в одной колонке
            function renderMain() {
                mode = 'main';
                panel.classList.remove('_where');
                setHead('', T.hints);
                const b = body();
                b.textContent = '';
                const who = whoBlock();
                if (who) b.append(who);
                const navs = make('div', '_h_navs');
                navs.append(stepRow(T.goal_where, T.where_sub, openWhereStep), stepRow(T.hints_ingame, T.whois_ingame_sub, openIngame));
                b.append(askBlock(), navs);
                const data = last;
                if (!data) { b.append(make('p', '_h_dim', failed ? T.hints_failed : T.marks_loading)); return; }
                if (!data.docs.length && !data.guides.length) b.append(make('p', '_h_dim', T.hints_empty));
                // README заплатки перевода — не слово автора игры: такие файлы идут отдельно, под именем файла
                for (const [own, title] of [[false, T.hints_author], [true, T.hints_other]]) {
                    const docs = data.docs.filter((f) => !!f.other === own);
                    if (!docs.length) continue;
                    b.append(make('h3', '', title));
                    for (const f of docs) b.append(stepRow(f.name, f.rel !== f.name ? f.rel : '', () => showDoc(f)));
                    if (!own) b.append(docTlBox());
                }
                if (data.guides.length) {
                    b.append(make('h3', '', T.hints_guides));
                    for (const g of data.guides) {
                        const row = make('a', '_h_row');
                        row.append(make('span', '_h_t', g.title));
                        row.title = g.title;
                        row.href = g.url;
                        row.target = '_blank';
                        row.rel = 'noopener noreferrer';
                        row.append(make('small', '', g.site));
                        b.append(row);
                    }
                }
                b.append(make('h3', '', T.hints_note));
                const area = make('textarea');
                area.value = data.note;
                area.maxLength = 5000;
                area.placeholder = T.hints_note_ph;
                const state = make('div', '_h_state');
                // Записываем, когда человек замолчал или ушёл из поля: отдельной кнопки «Сохранить» не нужно
                // last.note обновляем сразу: «К списку» из файла автора рисует поле заново из него, а не из старого текста
                noteArea = area;
                noteState = state;
                area.addEventListener('input', () => { last.note = area.value; state.textContent = ''; clearTimeout(noteTimer); noteTimer = setTimeout(() => saveNote(area, state), 1200); });
                area.addEventListener('blur', () => { if (noteTimer) saveNote(area, state); });
                area.addEventListener('focus', () => { try { if (typeof Input !== 'undefined' && Input.clear) Input.clear(); } catch (e) { /* без сброса */ } });
                b.append(area, state);
            }
            // Место П для «Подсказок»: прежняя панель (карточка, чит-меню) закрывается. show — вернулись с шага: первый экран заново
            function takePlace(label, again) {
                const l = lock();
                if (l) l.open({ owner: 'hints', label, slot, leave: shutHints, hide: hidePanel, show: () => { showPanel(); if (again) again(); } });
                panel.classList.add('_open');
                panel.classList.remove('_kb');
                setFull(false);
                showPanel();
                // Клавиша, зажатая при открытии, иначе осталась бы зажатой для движка: keyup уйдёт в панель
                try { if (typeof Input !== 'undefined' && Input.clear) Input.clear(); } catch (e) { /* без сброса */ }
            }
            // «Куда идти» (плитка ⚙, плашка цели, чит-меню): та же панель первым экраном — один бесплатный список выходов и людей
            // этой карты, без вопроса и кнопки с ценой
            function openWhere() {
                if (hidden()) return;
                if (!panel) build();
                takePlace(T.where_title, null);
                mode = 'where';
                panel.classList.add('_where');
                setHead('', T.where_title);
                const b = body();
                b.textContent = '';
                b.append(askBlock());
                askWhere();
            }
            goal.where = openWhere;
            window.__rpgWhere = openWhere;
            // Цель для карточки «Кто есть кто» («Показать путь»: к её сцене или к ней самой на этой карте)
            window.__rpgGoal = goal;
            function openHints() {
                if (hidden()) return;
                if (!panel) build();
                takePlace(T.hints_back, () => { if (mode !== 'main') renderMain(); });
                hereNow = null;
                last = null;
                renderMain();
                get().then(render).catch(() => { failed = true; if (mode === 'main') renderMain(); });
            }
            addMenuItem({ id: '_sys_hints', icon: 'book', label: T.hints, onClick: () => { closeMenu(); openHints(); } });
        }
        setupHints();
        // Ключ «rpgfix…» — свой у библиотеки (setupGameStorage его не уносит в сейвы игры): один на все игры этого браузера
        let firstRun = false;
        try { firstRun = !localStorage.getItem('rpgfix_keys_seen'); } catch (e) { /* без хранилища — без карточки */ }
        // Плашка после P уже на экране — ждём: карточка легла бы на «Подписать» и «Отменить»
        const firstCard = () => { const shot = document.getElementById('_shot'); if (shot && !shot.classList.contains('_out')) setTimeout(firstCard, 1000); else keysCard(); };
        if (firstRun) whenGameShown(() => setTimeout(firstCard, 1500));
        // «Где вышли»: уходя из игры (в библиотеку, «Назад», «Выход» игры), когда вкладку убрали (другая вкладка, телефон
        // заблокировали) и когда страницу выгружают (pagehide). «Играть» в библиотеке продолжит с неё, если она свежее
        // сейвов и моментов: сыгранное после перемотки без сохранения не пропадёт. Сбоку истории. Посреди сцены — тоже, на
        // той же реплике (mid; загрузка отмотает её, rewindMessage): iPhone выгружает свёрнутую вкладку, и сцена иначе
        // начиналась бы со старого сейва. Под «Скрыть» — тоже: игра под тёмным экраном стоит целой.
        // Только если после загрузки, своего момента или прошлой «Где вышли» играли (жали
        // клавиши, касались; keptAt): второе сворачивание или pagehide следом без игры новой точки не дают. У старой MV
        // без времени ввода (inputAt — Infinity) это не держит: там точка не чаще раза в 30 с (уходят нашими кнопками — не
        // чаще раза в 1,5 с, как у всех), иначе сворачивание и pagehide следом (уход кнопкой и pagehide рамки) дали бы
        // две-три одинаковые точки, а «Где вышли» хранится всего три. Вернулись во вкладку — счёт заново: иначе у старой MV
        // второй уход меньше чем через 30 с после первого (свернули, вернулись, поиграли, свернули) терялся
        let exitAt = 0;
        function exitPoint() {
            const at = inputAt();
            if (at <= keptAt || Date.now() - exitAt < (at === Infinity && !leaving ? 30e3 : 1500)) return NONE;
            let mid = false;
            try { mid = !!$gameMap.isEventRunning(); } catch (e) { return NONE; }
            let body = null;
            try { body = capture({ kind: 'auto', why: 'exit', side: true, quick: true, label: mid ? short(sayNow(), 118) : '' }); } catch (e) { body = null; }
            if (!body) return NONE;
            exitAt = Date.now();
            // standalone — для строки в журнале сервера: «iPhone · веб-приложение» или браузер (как отчёт об ошибке)
            let standalone = false;
            try { standalone = !!(navigator.standalone || matchMedia('(display-mode: standalone)').matches); } catch (e) { /* без этого */ }
            return send({ ...body, mid, standalone }, { urgent: true }).then((r) => (r && r.id) || null, () => null);
        }
        leaveHooks.push(() => exitPoint());
        // Момент (P) и его подпись ещё в дороге — уход их ждёт, как сейвы. Момент не записался (keptAt вернулся) — тогда «Где вышли»
        leaveHooks.push(() => { const kept = keptAt; return Promise.all([sending, signing]).then(() => (keptAt < kept ? exitPoint() : null)); });
        // Закрывают вкладку, а последний ввод был больше чем через 3 минуты после сейва, момента или точки (не «сейчас»: кто
        // бросил игру и ушёл, того не держим) — браузер переспросит: «Где вышли» при
        // закрытии записывается как получится (pagehide ниже). Уходят нашими кнопками (leaving), под «Скрыть» или у
        // старой MV без времени ввода — не спрашиваем
        window.addEventListener('beforeunload', (e) => {
            const at = inputAt();
            if (leaving || hidden() || at === Infinity || at - Math.max(stateAt, window.__rpgSavedAt || 0) < 3 * 60e3) return;
            e.preventDefault();
            e.returnValue = '';
        });
        document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') exitPoint(); else exitAt = 0; });
        window.addEventListener('pagehide', () => exitPoint());

        // Чит-меню перед «Открыть все сцены» запоминает момент — откат одним нажатием
        window.__rpgMoments = { remember, rememberPoint, loadPoint, roomScan };
        // Кнопки пульта на телефоне (setupTouchControls): сервер моментов есть — они появляются, нет — так и остаются спрятанными
        window.__rpgMarkPad = { shot: takeShot, rewindDown, rewindUp: () => holdBack(false) };
        // Место П (__rpgPanel) зовёт при каждой смене панели: плашка после P идёт за панелью
        window.__rpgToastFollow = toastFollow;
        for (const id of ['_btn_moment', '_btn_rewind']) { const b = document.getElementById(id); if (b) b.hidden = false; }
        if (window.__rpgRefit) window.__rpgRefit();   // картинка стоя держится над ними (padLift)

        // Открыли игру на моменте (окно игры в библиотеке → ?mark=<id>): сейв момента запрашиваем сразу, загружаем,
        // как только игра встанет на первый экран
        let launch = '';
        try { launch = new URLSearchParams(location.search).get('mark') || ''; } catch (e) { /* без адреса */ }
        if (!launch) return;
        const pending = fetchValue(launch);
        pending.catch(() => {});
        whenGameShown(() => pending.then(applySave).then(() => dropLaunchParam('mark'), () => gameNote(T.mark_load_failed)));
    }

    // Геймпад — как наши клавиши: свободные кнопки (их не заняла раскладка игры, Input.gamepadMapper) — наши. RT (держать) —
    // пропуск, как Ctrl; LT — перемотка, как Backspace; Back/Select — запомнить момент, как P; Start — меню ⚙. Пока открыто
    // меню ⚙ или плёнка перемотки, крестовина и A/B — им, а не игре (кнопки по стандартной раскладке браузера: 0 A, 1 B,
    // 6 LT, 7 RT, 8 Back, 9 Start, 12–15 крестовина). Плёнке и перемотке шлём те же клавиши, что и с клавиатуры
    function setupPadKeys() {
        const freePad = (n) => { try { return !(Input.gamepadMapper && Input.gamepadMapper[n] !== undefined); } catch (e) { return true; } };
        const key = (code, k) => window.dispatchEvent(new KeyboardEvent('keydown', { code, key: k, cancelable: true }));
        // Пропуск — прямо в состоянии кнопок движка и своим именем, а не Ctrl: тот у игры бывает занят (ACTIONS в setupTouchControls).
        // Держим каждый кадр, пока RT зажат: Input.clear (плёнка, читы) его снял бы
        const ctrl = (on) => { try { Input._currentState.rpgSkip = on; } catch (e) { /* движок ещё не загружен */ } };
        const panel = () => document.getElementById('_sys_panel');
        const menuOpen = () => !!panel()?.classList.contains('_open');
        const stripOpen = () => { const r = document.getElementById('_rewind'); return !!r && r.style.display !== 'none'; };
        // Игра свой опрос геймпада в это время не делает: иначе крестовина в меню водила бы героя. И пока не отпустят кнопки,
        // нажатые для нас (busy): B, закрывшая меню, иначе в тот же кадр открыла бы меню игры
        const ours = () => menuOpen() || stripOpen();
        let busy = false;
        const guard = () => {
            if (typeof Input === 'undefined' || !Input._updateGamepadState || Input._updateGamepadState.__rpgPad) return;
            const orig = Input._updateGamepadState;
            Input._updateGamepadState = function () { if (!ours() && !busy) return orig.apply(this, arguments); };
            Input._updateGamepadState.__rpgPad = true;
        };
        let at = -1;   // выбранный крестовиной пункт меню; меню перерисовывается (переключатели) — отмечаем каждый кадр
        const items = () => [...(panel()?.querySelectorAll('._sys_item') || [])].filter((el) => el.offsetParent);
        const mark = () => items().forEach((el, i) => el.classList.toggle('_pad', i === at));
        const pick = (dir) => {
            const list = items();
            if (!list.length) return;
            at = at < 0 ? 0 : (at + dir + list.length) % list.length;
            mark();
            list[at].scrollIntoView({ block: 'nearest' });
        };
        const chosen = () => panel()?.querySelector('._sys_item._pad');
        let prev = [];
        let skip = false;
        let frame = 0;
        // Отпустить пропуск: RT отпустили, геймпад отключили, окно потеряло фокус (там движок сам сбрасывает клавиши)
        const unskip = () => { if (skip) { skip = false; ctrl(false); } };
        window.addEventListener('blur', () => { skip = false; });
        // Нестандартная раскладка (у части геймпадов в Firefox и Linux) — номера кнопок другие: наших кнопок там нет
        const loop = () => {
            const pad = navigator.getGamepads ? [...navigator.getGamepads()].find((p) => p && p.mapping === 'standard') : null;
            if (!pad) { prev = []; frame = 0; busy = false; unskip(); return; }
            guard();
            const down = pad.buttons.map((b) => b.pressed);
            const was = prev;
            const hit = (n) => down[n] && !was[n];
            prev = down;
            // Игра перестаёт видеть геймпад — то, что было зажато (стик), отпускаем, иначе герой шёл бы под меню
            if (ours() && !busy && typeof Input !== 'undefined' && Input.clear) Input.clear();
            if (ours()) busy = true;
            else if (!down.some(Boolean)) busy = false;
            frame = requestAnimationFrame(loop);
            // Под «Скрыть» — ничего нашего; меню, если было открыто, закрываем
            if (window.__rpgPanic && window.__rpgPanic.isOn()) { if (menuOpen()) closeMenu(); unskip(); return; }
            if (menuOpen()) {
                if (hit(12)) pick(-1);
                else if (hit(13)) pick(1);
                else if (hit(0) && chosen()) chosen()._activate();
                else if (hit(1) || hit(9)) closeMenu();
                mark();
            } else if (stripOpen()) {
                const keys = { 12: 'ArrowUp', 13: 'ArrowDown', 14: 'ArrowLeft', 15: 'ArrowRight', 0: 'Enter', 1: 'Escape' };
                for (const [n, k] of Object.entries(keys)) if (hit(Number(n))) key(k, k);
                if (hit(6) && freePad(6)) key('Backspace', 'Backspace');
            } else {
                if (hit(8) && freePad(8)) { busy = true; key('KeyP', 'p'); }
                // LT держат — плёнка идёт назад (setupSceneMarks, holdBack); отпустили — стоит
                if (hit(6) && freePad(6)) key('Backspace', 'Backspace');
                // Под «Картинкой без текста» (V) меню спрятано — сначала вернуть всё как было
                if (hit(9) && freePad(9)) { at = -1; busy = true; setClean(false); openMenu(); pick(1); }
            }
            if (was[6] && !down[6] && freePad(6)) window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Backspace', key: 'Backspace' }));
            const want = !!down[7] && freePad(7) && !ours();
            if (want) ctrl(true);
            if (want !== skip) {
                skip = want;
                ctrl(want);
                // Отпустили RT — включённый кнопкой «Пропуск» остаётся включённым
                if (!want && window.__rpgRelatch) window.__rpgRelatch();
            }
        };
        const start = () => { if (!frame) frame = requestAnimationFrame(loop); };
        window.addEventListener('gamepadconnected', start);
        if (navigator.getGamepads && [...navigator.getGamepads()].some(Boolean)) start();
    }

    // Наши клавиши в игре (A, V, T, M): буква — наша, только если раскладка игры её не заняла (плагин мог повесить на неё
    // своё — тогда она его). Узнаём по keyCode, как и сама игра: на AZERTY и в русской раскладке буква та же, что для игры.
    // Не в полях ввода и не на экране ввода имени, без Ctrl/Alt/⌘/Shift, не под «Скрыть»
    const freeKey = (keyCode) => { try { return !(Input.keyMapper && Input.keyMapper[keyCode] !== undefined); } catch (e) { return true; } };
    const keyHelp = [];   // карточка «Клавиши»: { keyCode, text } — показываются только свободные в этой игре
    // Нажатие — наше: клавиша свободна и не в поле ввода. Общее для onOurKey и тех, кому надо знать это заранее (setupMute)
    function ourKeyHit(e, keyCode) {
        if (e.keyCode !== keyCode || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || !freeKey(keyCode)) return false;
        if (window.__rpgPanic && window.__rpgPanic.isOn()) return false;
        const t = e.target;
        if ((t && t.closest && t.closest('input, textarea, select, [contenteditable="true"]'))
            || (typeof SceneManager !== 'undefined' && typeof Scene_Name !== 'undefined' && SceneManager._scene instanceof Scene_Name)) return false;
        return true;
    }
    function onOurKey(keyCode, fn) {
        window.addEventListener('keydown', (e) => {
            if (!ourKeyHit(e, keyCode)) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            if (e.repeat) return;
            flip(fn);
            if (menuShown()) renderMenu();
        }, true);
    }
    // На экране реплика, которая ждёт «дальше», — не выбор, не ввод числа и не выбор предмета (asking). Сам вопрос, пока печатается
    // (_textState), — ещё реплика: касание его дописывает. Список уже открыт — выбирают: плагин пояснений (MPP_ChoiceEX) заново печатает
    // текст на каждый шаг по ответам
    const asking = () => $gameMessage.isChoice() || $gameMessage.isNumberInput() || $gameMessage.isItemChoice();
    const talking = () => {
        try {
            const w = SceneManager._scene && SceneManager._scene._messageWindow;
            return !!(w && $gameMessage.isBusy() && (!asking() || (w._textState && !listOpen())));
        } catch (e) { return false; }
    };

    // ============================================================================
    // КАРТИНКА БЕЗ ТЕКСТА: V или пункт ⚙ — окна игры (реплика, имя, меню) и наши кнопки спрятаны, видна сама сцена.
    // Любая клавиша или касание — всё как было; само нажатие игре не уходит, чтобы не перелистнуть реплику.
    // P (момент) и H (скрыть) работают и так: момент — чистым кадром
    // ============================================================================
    let cleanView = false;
    let setClean = () => {};
    // Перемотка по репликам для жестов и колеса — ставит setupSceneMarks
    let linesBack = () => {};
    let linesForward = () => {};
    let rewindShown = () => false;
    let rewindTalk = () => false;   // открыта на «Репликах»: разговор списком
    function setupCleanView() {
        const style = document.createElement('style');
        // Скрыто и то, что наши окна показывают своим style (кнопки гаснут и загораются сами)
        // Окна ghosts.js («Рядом», передача, записка на карте) стоят в body — своим правилом, а не через контейнер меню ⚙. Пульт — без
        // display: по нему стоит картинка (padLift), и при щипке она прыгнула бы
        style.textContent = 'html._rpg_clean #_mob_ctrl { visibility: hidden !important; } html._rpg_clean #_sys_menu_container, html._rpg_clean #_near_btn, html._rpg_clean #_near, html._rpg_clean #_trade, html._rpg_clean #_trade_card, html._rpg_clean #_map_note, html._rpg_clean #_game_note, html._rpg_clean #_keys { display: none !important; }';
        const layers = new Map();   // слой окон → видим ли он был у игры
        const hideLayer = () => {
            const layer = typeof SceneManager !== 'undefined' && SceneManager._scene && SceneManager._scene._windowLayer;
            if (!layer) return;
            if (!layers.has(layer)) layers.set(layer, layer.visible);
            layer.visible = false;
        };
        let timer = null;
        let hint = null;
        setClean = (on, note = true) => {
            if (on === cleanView) return;
            cleanView = on;
            document.documentElement.classList.toggle('_rpg_clean', on);
            // Плашки рамки (значок «Вместе», приглашение) — тоже не на картинке (GameFrame)
            if (FRAMED) try { window.parent.postMessage({ type: 'rpg:clean', on }, '*'); } catch (e) { /* без рамки */ }
            if (on) {
                if (!style.parentNode) (document.head || document.documentElement).appendChild(style);
                hideLayer();
                // Сцена сменилась сама (событие по времени) — у новой тоже без окон
                timer = setInterval(hideLayer, 200);
                if (!note) return;
                hint = document.createElement('div');
                // Общая плашка: белая строка без подложки на снегу и песке не читалась
                hint.className = '_mk_plate';
                hint.style.cssText = 'position:fixed; left:50%; bottom:max(18px, env(safe-area-inset-bottom)); transform:translateX(-50%); white-space:nowrap; pointer-events:none; z-index:2147483646; transition:opacity .6s;';
                hint.textContent = TOUCH_FIRST ? T.clean_back_touch : T.clean_back;
                document.body.appendChild(hint);
                const h = hint;
                setTimeout(() => { h.style.opacity = '0'; }, 2200);
                setTimeout(() => h.remove(), 3000);
            } else {
                clearInterval(timer);
                for (const [layer, was] of layers) layer.visible = was;
                layers.clear();
                if (hint) { hint.remove(); hint = null; }
            }
        };
        // Пока картинка без текста — касания и щелчки не игре; отпустили палец или кнопку мыши — текст вернулся. Хвост
        // того же нажатия (mouseup, click, у касаний — запоздалые события мыши) тоже не игре: плагины ловят и click
        let tailUntil = 0;
        const swallow = (e) => {
            if (!cleanView && performance.now() > tailUntil) return;
            if (e.cancelable && e.type !== 'pointerup') e.preventDefault();
            e.stopImmediatePropagation();
            // Два пальца — «скрыть» или щипок (setupTwoFingers): картинка остаётся без текста
            if (e.type === 'pointerup' && cleanView && !window.__rpgMulti) { setClean(false); tailUntil = performance.now() + 400; }
        };
        for (const type of ['pointerdown', 'pointerup', 'pointermove', 'mousedown', 'mouseup', 'mousemove', 'touchstart', 'touchmove', 'touchend', 'click', 'wheel', 'contextmenu']) {
            window.addEventListener(type, swallow, { capture: true, passive: false });
        }
        window.addEventListener('keydown', (e) => {
            if (!cleanView || e.code === 'KeyP' || e.code === 'KeyH' || e.ctrlKey || e.metaKey || /^F\d+$/.test(e.key)) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            if (!e.repeat) setClean(false);
        }, true);
        onOurKey(86, () => { closeMenu(); setClean(true); });
        keyHelp.push({ keyCode: 86, text: T.keys_clean });
        queueMicrotask(() => addMenuItem({ id: '_sys_clean', icon: 'clean', label: T.clean, short: T.clean_short, onClick: () => { closeMenu(); setClean(true); } }));
    }

    // У игры на колесе и правой кнопке может быть своё: журнал реплик (плагин бэклога открывается колесом вверх) или «спрятать
    // окно». Тогда они её — наше не мешает (setupMouseReading, карточка «Клавиши»)
    const BACKLOG_PLUGIN = /back_?log|text_?log|message_?log|msg_?log|tmlogwindow|履歴|バックログ/i;
    const HIDE_PLUGIN = /hid(e|den)_?(message|msg|window)|(message|msg|window)_?hid(e|den)|消去|非表示/i;
    const gamePlugin = (re) => { try { return (window.$plugins || []).some((p) => p && p.status && re.test(String(p.name))); } catch (e) { return false; } };
    // На экране активный список (выбор плагина, меню поверх реплики): колесо и правая кнопка — его
    const listOpen = () => {
        try {
            const layer = SceneManager._scene && SceneManager._scene._windowLayer;
            return !!layer && typeof Window_Selectable !== 'undefined'
                && layer.children.some((w) => w instanceof Window_Selectable && w.active && w.visible && (!w.isOpen || w.isOpen()));
        } catch (e) { return false; }
    };

    // Шаг колеса: −1 — вверх, 1 — вниз, 0 — ещё нет. s — память между событиями { last, sum, done, stepAt }.
    // Колесо мыши — шаг на щелчок. Тачпад за один жест шлёт десятки мелких событий и ещё хвост инерции — шаг один на жест,
    // когда набралось WHEEL_PAD точек; жест кончился, когда событий нет WHEEL_GAP мс
    const WHEEL_GAP = 250;
    const WHEEL_PAD = 30;
    // Тачпад Chrome и Safari выдают тем, что у него wheelDeltaY — это −3 × deltaY; у колеса — щелчки по 120. Без
    // wheelDeltaY (Firefox) колесо идёт строками (deltaMode 1), тачпад — точками
    const wheelPad = (e) => (e.wheelDeltaY ? Math.abs(e.wheelDeltaY + 3 * e.deltaY) < 1 : e.deltaMode === 0);
    function wheelStep(s, e, now) {
        const px = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
        const fresh = now - s.last > WHEEL_GAP;
        s.last = now;
        if (!px || Math.abs(e.deltaX || 0) > Math.abs(e.deltaY)) return 0;
        if (!wheelPad(e)) {
            // Колесо со свободным ходом сыплет щелчками — не чаще шага в 80 мс
            if (now - (s.stepAt || 0) < 80) return 0;
            s.stepAt = now;
            return px < 0 ? -1 : 1;
        }
        if (fresh) { s.sum = 0; s.done = false; }
        if (s.done) return 0;
        s.sum += px;
        if (Math.abs(s.sum) < WHEEL_PAD) return 0;
        s.done = true;
        return s.sum < 0 ? -1 : 1;
    }

    // Мышь в игре, как в визуальных новеллах: пока реплика ждёт «дальше» и списка нет, колесо вверх открывает перемотку на
    // прошлой реплике, дальше колесо листает плёнку (вниз за самую новую — закрыть); пока зажата правая кнопка — картинка
    // без текста, отпустили — текст вернулся. Само колесо и нажатие игре не уходят. Колесо вниз — игре, как было
    function setupMouseReading() {
        const free = (e) => !(window.__rpgPanic && window.__rpgPanic.isOn()) && !document.getElementById('_sys_panel')?.classList.contains('_open')
            && !(e.target && e.target.closest && (e.target.closest(OUR_UI) || e.target.closest(OUR_LAYERS) || isGameControl(e.target)));
        const reading = (e) => talking() && !listOpen() && free(e);
        const s = { last: 0, sum: 0, done: false, stepAt: 0 };
        window.addEventListener('wheel', (e) => {
            // Щипок тачпада — масштаб страницы; под «Скрыть» — ничего нашего
            if (e.ctrlKey || (window.__rpgPanic && window.__rpgPanic.isOn())) return;
            const open = rewindShown();
            if (!open && (e.deltaY >= 0 || !reading(e) || gamePlugin(BACKLOG_PLUGIN))) return;
            // Плёнку ведут вбок — пусть едет
            if (open && Math.abs(e.deltaX || 0) > Math.abs(e.deltaY)) return;
            // «Реплики» тачпадом — обычная прокрутка: жест на реплику заставлял бы махать по разу на строку. Хвост жеста, который
            // перемотку и открыл, — ещё не прокрутка: увёл бы список сразу вверх
            if (rewindTalk() && wheelPad(e) && performance.now() - s.last > WHEEL_GAP) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            const d = wheelStep(s, e, performance.now());
            if (d < 0) linesBack();
            else if (d > 0) linesForward();
        }, { capture: true, passive: false });
        window.addEventListener('pointerdown', (e) => {
            if (e.pointerType !== 'mouse' || e.button !== 2 || cleanView || !reading(e) || gamePlugin(HIDE_PLUGIN)) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            // Отпускание кнопки вернёт текст само (setupCleanView), а меню браузера не всплывёт
            setClean(true, false);
        }, true);
    }

    // Телефон: касание экрана — «дальше» по тексту, как в визуальных новеллах. Касания по игре на телефоне идут джойстику,
    // остальные глотает setupTouchModeToggle, и реплику листали только кнопкой Z. Пока на экране реплика без выбора, короткое
    // касание где угодно, кроме наших кнопок, — нажатие «ОК». Включены «Касания по игре» — их и так получает сама игра.
    // Там же жесты, тоже как в новеллах: палец держат (450 мс) — текст бежит, пока держат (как Ctrl); провели вверх —
    // картинка без текста; провели влево — перемотка на прошлой реплике. Только пока реплика ждёт «дальше»: не на карте, не в
    // меню, не на выборе и не на вводе имени. Лёг второй палец — жест уже не наш. На джойстике — только касание: палец там
    // лежит и толкает его, чтобы потом сразу идти, — это не пропуск и не жест
    const SWIPE_PX = 56;   // столько пальцем — уже жест, а не дрогнувшее касание
    // Влево — не от самого правого края: там жест «Назад» Android (навигация жестами), он увёл бы из игры в библиотеку
    const EDGE_PX = 48;
    // Что сделал палец: d — где и когда лёг, x, y — где поднялся. Медленно провёл (дольше 800 мс) — не жест: так водят по
    // экрану, читая
    function touchGesture(d, x, y, now, width) {
        const dx = x - d.x, dy = y - d.y;
        if (Math.hypot(dx, dy) <= 14) return now - d.at <= 400 ? 'tap' : '';
        if (now - d.at > 800) return '';
        if (-dy >= SWIPE_PX && Math.abs(dx) * 2 <= -dy) return 'up';
        if (d.x < width - EDGE_PX && -dx >= SWIPE_PX && Math.abs(dy) * 2 <= -dx) return 'left';
        return '';
    }
    function setupTapToRead() {
        if (!TOUCH_FIRST) return;
        // «ОК» держим до первого обновления ввода в игре: по времени (80 мс) под нагрузкой кадр бывал длиннее, и игра
        // нажатия не видела
        let okHeld = false;
        const pressOk = () => {
            if (typeof Input === 'undefined' || !Input._currentState || typeof Input.update !== 'function') return;
            if (!Input.update.__rpgOk) {
                const orig = Input.update;
                Input.update = function() {
                    const r = orig.apply(this, arguments);
                    if (okHeld) { okHeld = false; this._currentState.ok = false; }
                    return r;
                };
                Input.update.__rpgOk = true;
            }
            Input._currentState.ok = true;
            okHeld = true;
        };
        // Пропуск, пока держат палец: как RT геймпада (setupPadKeys) — прямо в состоянии кнопок движка и каждый кадр, иначе
        // Input.clear (плёнка, читы) снял бы его. Экранная «Пропуск» горит, пока держат
        let skip = false;
        const skipFrame = () => {
            if (!skip) return;
            try { Input._currentState.rpgSkip = true; } catch (e) { /* движок ещё не загружен */ }
            requestAnimationFrame(skipFrame);
        };
        const setSkip = (on) => {
            if (on === skip) return;
            skip = on;
            const btn = document.getElementById('_btn_skip');
            if (btn && !btn.classList.contains('_latched')) btn.classList.toggle('_on', on);
            if (on) { skipFrame(); return; }
            try { Input._currentState.rpgSkip = false; } catch (e) { /* движок ещё не загружен */ }
            // Отпустили — включённая кнопкой «Пропуск» остаётся включённой
            if (window.__rpgRelatch) window.__rpgRelatch();
        };
        let down = null;
        let holdTimer = 0;
        window.addEventListener('pointerdown', (e) => {
            if (!e.isPrimary) { if (down) { down.multi = true; clearTimeout(holdTimer); } return; }
            clearTimeout(holdTimer);
            down = null;
            if (window.__rpgTouchEnabled || e.button > 0 || !talking() || document.getElementById('_sys_panel')?.classList.contains('_open')) return;
            // Второе касание сразу за ответом (setupAnswers) реплику не листает
            if (performance.now() < window.__rpgAnswered) return;
            // Касание по открытому списку или кнопке движка перехватчик пропускает в игру — это не «листать реплику»
            if (window.__rpgTouchToUi && window.__rpgTouchToUi(e)) return;
            const t = e.target;
            if (t && t.closest && ((t.closest(OUR_UI) && !t.closest('#_stick_zone, #_stick')) || t.closest(OUR_LAYERS) || isGameControl(t))) return;
            // Джойстик — видимый круг и 24 px вокруг, а не вся его зона: та накрывает почти половину картинки слева, и жесты там не
            // работали. Без запаса палец, лёгший чуть выше круга, мотал бы текст. Не виден (реплика на полной картинке) — его там нет
            const st = document.getElementById('_stick'), s = st && getComputedStyle(st).pointerEvents !== 'none' && st.getBoundingClientRect();
            const d = down = { id: e.pointerId, x: e.clientX, y: e.clientY, at: performance.now(), moved: 0, held: false, multi: false,
                stick: !!s && s.width > 0 && e.clientX > s.left - 24 && e.clientX < s.right + 24 && e.clientY > s.top - 24 && e.clientY < s.bottom + 24 };
            if (d.stick) return;
            holdTimer = setTimeout(() => {
                if (down !== d || d.moved > 14 || !talking()) return;
                d.held = true;
                setSkip(true);
            }, 450);
        }, { capture: true, passive: true });
        window.addEventListener('pointermove', (e) => {
            const d = down;
            if (d && e.pointerId === d.id) d.moved = Math.max(d.moved, Math.hypot(e.clientX - d.x, e.clientY - d.y));
        }, { capture: true, passive: true });
        const lift = (e) => {
            const d = down;
            if (!d || e.pointerId !== d.id) return;
            down = null;
            clearTimeout(holdTimer);
            if (d.held) { setSkip(false); return; }
            if (d.multi || e.type !== 'pointerup' || !talking()) return;
            const g = touchGesture(d, e.clientX, e.clientY, performance.now(), innerWidth);
            if (g === 'tap') {
                // Вопрос дописываем сами: «ОК» игра в том же кадре приняла бы и за ответ на открывшийся выбор
                const w = SceneManager._scene._messageWindow;
                if (asking() && !w.pause) w._showFast = true; else pressOk();
            }
            else if (d.stick) return;
            else if (g === 'up') setClean(true);
            else if (g === 'left') linesBack();
        };
        window.addEventListener('pointerup', lift, { capture: true, passive: true });
        window.addEventListener('pointercancel', lift, { capture: true, passive: true });
        // Ушли из вкладки с пальцем на экране — его отпускания не будет
        const drop = () => { clearTimeout(holdTimer); down = null; setSkip(false); };
        window.addEventListener('blur', drop);
        document.addEventListener('visibilitychange', () => { if (document.hidden) drop(); });
        // Подсказка о жестах — один раз, на первой реплике, что ждёт «дальше»: иначе о них не узнать. Карточка клавиш на
        // экране — после неё
        let seen = true;
        try { seen = !!localStorage.getItem('rpgfix_gestures_seen'); } catch (e) { /* без хранилища — без подсказки */ }
        if (seen) return;
        const hintTimer = setInterval(() => {
            if (window.__rpgTouchEnabled || cleanView || !talking() || hintWaits()) return;
            clearInterval(hintTimer);
            try { localStorage.setItem('rpgfix_gestures_seen', '1'); } catch (e) { /* покажем и в следующий раз */ }
            gameNote(T.gestures_hint);
        }, 1000);
    }

    // Без звука: M или пункт ⚙ — тихо сразу, не заходя в настройки игры (во многих H-играх их нет). Ещё раз — как было.
    // Общая громкость движка и ролики; громкость в настройках самой игры не меняется
    function setupMute() {
        let muted = false;
        let before = 1;
        const set = (on) => {
            muted = on;
            try {
                if (typeof WebAudio !== 'undefined') {
                    if (on) before = typeof WebAudio._masterVolume === 'number' ? WebAudio._masterVolume : 1;
                    if (typeof WebAudio.setMasterVolume === 'function') WebAudio.setMasterVolume(on ? 0 : before);
                    // MV до 1.6: общей громкости ещё нет, есть её узел
                    else if (WebAudio._masterGainNode) WebAudio._masterGainNode.gain.value = on ? 0 : 1;
                }
            } catch (e) { /* без звука движка */ }
            // Общий флаг: пока «Без звука» включён, ни play() ролика, ни касание звук ему не возвращают
            window.__rpgOwnerMute = on;
            // Что у ролика было до нас, то и вернём: ролик, который игра заглушила сама, не должен получить звук
            // Ролики только в памяти (титул: MpiTitleMovie) на странице не видны — берём и тех, что созданы или прошли через play().
            // Свой ролик «экран не гаснет» (setupWakeLock) не глушим: без звука он экран не держит.
            // Включаем после unlockVideo того же нажатия: он мог успеть вернуть звук ролику, которого мы ждали
            const own = ownStore();
            const all = new Set(document.querySelectorAll('video:not(#_wake_video), audio'));
            own.list = own.list.filter((r) => { const v = r.deref(); if (v && v.id !== '_wake_video') all.add(v); return !!v; });
            all.forEach((m) => {
                if (on) {
                    ownRemember(m); m.muted = true;
                    // WebKit ставит на паузу заглушённый ролик, которого нет на странице (титул в памяти, звук выключили
                    // «Без звука» уже на ходу): кладём его точкой, как при запуске без звука
                    // (обычно он уже лежит точкой с самого play(), это запасной путь)
                    if (m.tagName === 'VIDEO' && !m.paused && !m.ended && !m.__rpgDot) parkVideo(m);
                    return;
                }
                if (!own.prev.has(m)) return;   // появился под «Без звука» и ещё не шёл: мы его не глушили
                const back = own.prev.get(m);
                own.prev.delete(m);
                if (m.paused && m.tagName === 'VIDEO') {
                    // Safari сам запускает остановленный ролик, когда ему вернули звук: отдаём звук при ближайшем play()
                    // (там же touched и заглушка игры), а сейчас оставляем как есть.
                    // У <audio> play() не обёрнут: отложенный звук никто бы не вернул — ему звук отдаём сразу
                    if (m.muted !== back) m.__rpgOwnPending = back;
                    return;
                }
                // Точку идущему ролику оставляем: вынутый из документа ролик WebKit паузит, и титул замирает.
                // Уйдёт сама по паузе/ended/emptied
                m.muted = back;
                // Ролик, который мы заглушили до касания и касание уже было: звук ему вернуть сейчас
                if (m.muted && mutedState.touched && mutedVideos.has(m)) { m.muted = false; mutedVideos.delete(m); }
            });
            gameNote(on ? T.mute_on : T.mute_off);
        };
        // Нажатие M, которое сейчас включит «Без звука» (и клик по его пункту): unlockVideo на нём звук роликам не
        // возвращает — иначе он на миллисекунды включался бы и тут же глушился снова
        window.__rpgMuteWillOn = (e) => !muted && ((e.type === 'keydown' && !e.repeat && ourKeyHit(e, 77))
            || (e.type === 'click' && !!(e.target && e.target.closest && e.target.closest('#_sys_mute'))));
        onOurKey(77, () => set(!muted));
        keyHelp.push({ keyCode: 77, text: T.keys_mute });
        queueMicrotask(() => addMenuItem({ id: '_sys_mute', icon: 'mute', label: T.mute, isOn: () => muted, onClick: () => set(!muted) }));
    }

    // Турбо ×3 (T или пункт ⚙): игра считает три кадра за один — только на карте и в бою: в меню и на титуле курсор
    // от этого бегал втрое быстрее. Выбор — на эту игру: раньше турбо сбрасывалось при каждом запуске
    function setTurbo(on) {
        window.__rpgTurbo = on;
        gameSettings.set('turbo', on);
        if (!on || window.__turboHookInjected) return;
        window.__turboHookInjected = true;
        const turboHook = setInterval(() => {
            if (typeof SceneManager === 'undefined' || !SceneManager.updateMain || SceneManager.__turboPatched) return;
            SceneManager.__turboPatched = true;
            const origUpdate = SceneManager.updateMain;
            SceneManager.updateMain = function() {
                origUpdate.call(this);
                const s = this._scene;
                if (!window.__rpgTurbo || !((typeof Scene_Map !== 'undefined' && s instanceof Scene_Map) || (typeof Scene_Battle !== 'undefined' && s instanceof Scene_Battle))) return;
                for (let i = 0; i < 2; i++) {
                    if (this.updateInputData) this.updateInputData();
                    if (this.updateManagers) this.updateManagers();
                    if (this.updateScene) this.updateScene();
                }
            };
            clearInterval(turboHook);
        }, 500);
    }
    function setupTurbo() {
        if (gameSettings.get('turbo')) setTurbo(true);
        onOurKey(84, () => { setTurbo(!window.__rpgTurbo); gameNote(window.__rpgTurbo ? T.turbo_on : T.turbo_off); });
        keyHelp.push({ keyCode: 84, text: T.keys_turbo });
    }

    // Игра стоит, пока её закрывает наш экран (H, плёнка перемотки): кадр не обновляется — сцена, бой, события и таймеры
    // игры вместе с ним, и нажатия, в том числе с геймпада, до неё не доходят. Раньше под плёнкой игра шла: после проигрыша
    // кнопка A геймпада уводила «Игру окончена» на титул. Кто держит — по имени: открыли плёнку и нажали H — снятие
    // скрытия игру не пускает, пока открыта плёнка
    const holds = new Set();
    // Когда ушло то, что закрывало игру (перемотка, «Ранее в игре», меню ⚙, панель): под его кнопкой может стоять «скрыть»
    // (#_btn_hide). Infinity — «Ранее в игре» ещё открыто: рамка говорит, что убрала его, позже второго касания
    let freeAt = -Infinity;
    let heldAt = -Infinity;   // когда сняли любую паузу, и «Скрыть» тоже: ответы под картинкой (setupAnswers) сразу после неё не слушают
    function holdGame(who, on) {
        if (on) holds.add(who); else { if (holds.delete(who)) heldAt = performance.now(); if (who !== 'panic') freeAt = performance.now(); }
        holdHook();
    }
    // Обёртка кадра — с запуска, как только движок поднялся (или сразу, если уже держат: «Скрыть» на загрузке — иначе игра пошла бы под
    // тёмным экраном). Одно меню ⚙ игру не держит, пока на экране «Загрузка» и когда в «Играть вместе» есть гости: у них она встала бы
    // посреди хода. Спрашиваем каждый кадр — гость приходит и уходит при открытом меню.
    // Она же следит, чтобы ввод между двумя кадрами сцены читался один раз: на iPhone пара плагинов (YEP_X_CoreUpdatesOpt и
    // YEP_FpsSynchOption) читает его дважды, и «только что нажали» гасло раньше, чем его видело окно, — ни Z, ни касание строки.
    // Обёртка ввода одна на игру: поверх неё встаёт хук комнаты (together-host), и вторая наша поверх него глушила бы ввод насовсем —
    // внутренней казалось бы, что его уже прочли. inputRead: null — кадра сцены ещё не видели: у игры, что обновляет сцену мимо
    // updateScene, чтение не считаем
    let inputRead = null;
    let readHooked = false;
    function holdHook() {
        clearTimeout(holdHook.t);
        if (typeof SceneManager === 'undefined' || typeof SceneManager.updateScene !== 'function' || !(SceneManager._scene || holds.size)) {
            if (holds.size || performance.now() < 120e3) holdHook.t = setTimeout(holdHook, 100);
            return;
        }
        const read = SceneManager.updateInputData;
        if (typeof read === 'function' && !readHooked) {
            readHooked = true;
            // Метку хука комнаты (__tg) — с собой: он уже внутри и второй раз вставать не должен
            SceneManager.updateInputData = Object.assign(function() {
                if (inputRead) return undefined;
                if (inputRead === false) inputRead = true;
                return read.apply(this, arguments);
            }, read);
        }
        if (SceneManager.updateScene.__rpgHold) return;
        const orig = SceneManager.updateScene;
        const goes = () => !holds.size || (holds.size === 1 && holds.has('menu') && ((window.__rpgTogether && window.__rpgTogether.peers()) || !!document.getElementById('_loading_hint')));
        SceneManager.updateScene = function() { inputRead = false; return goes() ? orig.apply(this, arguments) : undefined; };
        SceneManager.updateScene.__rpgHold = true;
    }

    // Звук игры на паузе и обратно: WebAudio и ролики — и те, что игра держит в памяти и рисует картинкой (MoviePicture).
    // Кто держит — по имени, как holdGame: «Скрыть» и галерея библиотеки
    // над игрой («Её сцены», rpg:hold) могут лечь друг на друга, и снятие одного не включит звук, пока держит другой
    const mutes = new Set();
    let muteSaved = null;
    function muteAll(who, on) {
        const ctx = typeof WebAudio !== 'undefined' && WebAudio._context;
        const was = mutes.size > 0;
        if (on) mutes.add(who); else mutes.delete(who);
        if (!was && mutes.size) {
            const media = new Set([...document.querySelectorAll('video, audio'), ...ownStore().list.map((r) => r.deref()).filter(Boolean)]);
            muteSaved = { audio: !!(ctx && ctx.state === 'running'), media: [...media].filter((m) => !m.paused) };
            if (muteSaved.audio) ctx.suspend().catch(() => {});
            muteSaved.media.forEach((m) => { try { m.pause(); } catch (e) { /* ролик уже ушёл */ } });
            // Скрыли на загрузке — звук игра заведёт уже под тёмным экраном
            muteAll.t = setInterval(() => { const c = typeof WebAudio !== 'undefined' && WebAudio._context; if (c && c.state === 'running') { muteSaved.audio = true; c.suspend().catch(() => {}); } }, 200);
        } else if (was && !mutes.size && muteSaved) {
            clearInterval(muteAll.t);
            if (muteSaved.audio && ctx) ctx.resume().catch(() => {});
            muteSaved.media.forEach((m) => { try { const p = m.play(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* ролик уже ушёл */ } });
            muteSaved = null;
        }
    }
    // «Её сцены» в карточке «Кто есть кто»: рамка открыла галерею библиотеки над игрой и держит игру (rpg:hold) — кадр стоит, звук на
    // паузе; закрыли — игра идёт с той же реплики. Не панель: под галереей карточка остаётся, как была
    // when: 'play' — «Ранее в игре» (RecapPlate): лист глухой, а игра под ним грузится. Загрузку, титул и вход в сейв не держим, встаём
    // на карте или в бою: вступление иначе прошло бы невидимым. Дошла ли игра до них, знаем только мы, поэтому ждём здесь
    function setupLibraryHold() {
        const playing = () => {
            const s = typeof SceneManager !== 'undefined' && SceneManager._scene;
            // _active — сцена запущена (MV и MZ). ?mark= и ?slot= в адресе — нужное место ещё не загружено, это чужая карта
            return !!s && !!s._active && !SceneManager._nextScene && !/[?&](?:mark|slot)=/.test(location.search)
                && ((typeof Scene_Map !== 'undefined' && s instanceof Scene_Map) || (typeof Scene_Battle !== 'undefined' && s instanceof Scene_Battle));
        };
        let waiting = 0;
        window.addEventListener('message', (e) => {
            if (e.source !== window.parent || !e.data || e.data.type !== 'rpg:hold') return;
            const on = !!e.data.on, who = e.data.when === 'play' ? 'recap' : 'library';
            const hold = () => { holdGame(who, on); muteAll(who, on); };
            if (who === 'recap') clearInterval(waiting);
            if (on && who === 'recap') { freeAt = Infinity; waiting = setInterval(() => { if (playing()) { clearInterval(waiting); hold(); } }, 50); return; }
            hold();
            if (on) return;
            // Клавиша, зажатая в миг паузы, отпущена, пока игра не слышала, — иначе герой шёл бы сам
            try { if (typeof Input !== 'undefined' && Input.clear) Input.clear(); if (typeof TouchInput !== 'undefined' && TouchInput.clear) TouchInput.clear(); } catch (err) { /* без сброса */ }
            if (window.__rpgRelatch) window.__rpgRelatch();
        });
    }

    // Замок библиотеки считает минуты без действий, а нажатия в рамке до библиотеки не доходят: говорим ей, что человек здесь
    // (не чаще раза в 10 секунд). Геймпад событий не шлёт — его спрашиваем раз в секунду. Время последнего действия — и слою
    // призраков («нет на месте» через две минуты): оно обновляется при каждом нажатии, а не раз в десять секунд
    function setupActive() {
        window.__rpgActiveAt = Date.now();
        if (!FRAMED) return;
        let beat = 0;
        const alive = () => {
            const now = Date.now();
            window.__rpgActiveAt = now;
            if (now - beat < 10e3) return;
            beat = now;
            try { window.parent.postMessage({ type: 'rpg:active' }, '*'); } catch (e) { /* без рамки */ }
        };
        for (const type of ['keydown', 'pointerdown', 'touchstart', 'wheel']) window.addEventListener(type, alive, { capture: true, passive: true });
        setInterval(() => {
            try {
                const pads = navigator.getGamepads ? navigator.getGamepads() : [];
                for (const pad of pads) if (pad && (pad.buttons.some((b) => b.pressed) || pad.axes.some((a) => Math.abs(a) > 0.5))) { alive(); return; }
            } catch (e) { /* геймпады закрыты политикой страницы */ }
        }, 1000);
    }

    // ============================================================================
    // «СКРЫТЬ»: H в игре (как H в библиотеке) — экран закрыт тёмным, звук и сама игра на паузе, вкладка браузера
    // подписана нейтрально (это делает библиотека: rpg:quiet). Ещё раз H или касание — всё как было
    // ============================================================================
    function setupPanic() {
        let on = false;
        const cover = document.createElement('div');
        cover.id = '_panic';
        cover.style.cssText = 'display:none; position:fixed; inset:0; z-index:2147483647; background:var(--mk-bg-deep); cursor:pointer; touch-action:none;';
        const hint = document.createElement('div');
        hint.style.cssText = 'position:absolute; left:50%; bottom:24px; transform:translateX(-50%); color:rgba(255,255,255,0.4); font:500 12px var(--mk-font); white-space:nowrap; transition:opacity .6s;';
        hint.textContent = TOUCH_FIRST ? T.hide_back_touch : T.hide_back;
        cover.appendChild(hint);
        // Как вернуть — видно пару секунд, потом экран просто чёрный и чужого взгляда не зовёт; тронули мышь или нажали не ту
        // клавишу — строка снова на месте
        let hintTimer = 0;
        const flash = () => {
            if (!on) return;
            clearTimeout(hintTimer);
            hint.style.opacity = '1';
            hintTimer = setTimeout(() => { hint.style.opacity = '0'; }, 2500);
        };
        cover.addEventListener('pointermove', flash);
        // Скрывают второпях, часто двумя касаниями подряд: первые 0,6 с касаний не слушаем, иначе второе вернуло бы картинку. Решает миг,
        // когда палец лёг (at): и на тёмный экран, и двумя пальцами (setupTwoFingers). H и библиотеки это не касается
        const DEAF_MS = 600;
        // И возвращают двумя подряд: ещё 0,4 с экран, уже прозрачный, держит касания — под строкой «Коснитесь, чтобы вернуть» стоит
        // «скрыть», и второе касание гасило игру снова, а по картинке листало реплику
        const TAIL_MS = 400;
        let tail = 0;
        let since = 0;
        const deaf = (at) => on && at - since < DEAF_MS;
        let finger = null;
        cover.addEventListener('pointerdown', (e) => { finger = deaf(performance.now()) ? null : e.pointerId; });
        function set(next) {
            if (next === on) return;
            on = next;
            since = performance.now();
            finger = null;
            holdGame('panic', on);
            muteAll('panic', on);
            if (on) {
                // Иначе первое касание тёмного экрана снимало бы картинку без текста, а не его
                setClean(false);
                // Последним в странице: поверх всех наших окон, открытых раньше
                document.body.appendChild(cover);
                clearTimeout(tail);
                cover.style.opacity = '';
                cover.style.display = 'block';
                flash();
            } else {
                cover.style.opacity = '0';
                tail = setTimeout(() => { cover.style.display = 'none'; }, TAIL_MS);
                // Клавиша, зажатая в миг скрытия, отпущена, пока игра не слышала, — иначе герой шёл бы сам
                try { if (typeof Input !== 'undefined' && Input.clear) Input.clear(); if (typeof TouchInput !== 'undefined' && TouchInput.clear) TouchInput.clear(); } catch (e) { /* без сброса */ }
                if (window.__rpgRelatch) window.__rpgRelatch();
            }
            if (FRAMED) try { window.parent.postMessage({ type: 'rpg:quiet', on }, '*'); } catch (e) { /* без рамки */ }
        }
        // Раньше игры и её плагинов (захват): H — наша, кроме полей ввода и экрана ввода имени (там это буква).
        // Пока скрыто, клавиши до игры не доходят — кроме браузерных (F5, F11, Tab, сочетания с Ctrl)
        const onKey = (e) => {
            const t = e.target;
            // Поле числа (чит-меню) буквы не ждёт: там H — тоже «скрыть»
            const typing = (t && t.closest && t.closest('input, textarea, select, [contenteditable="true"]') && !t.closest('input[inputmode="numeric"], input[type="number"]'))
                || (typeof SceneManager !== 'undefined' && typeof Scene_Name !== 'undefined' && SceneManager._scene instanceof Scene_Name);
            if (e.code === 'KeyH' && !e.ctrlKey && !e.metaKey && !e.altKey && (!typing || on)) {
                e.preventDefault();
                e.stopImmediatePropagation();
                if (e.type === 'keydown' && !e.repeat) set(!on);
                return;
            }
            if (on && !e.ctrlKey && !e.metaKey && e.key !== 'Tab' && !/^F\d+$/.test(e.key)) { e.preventDefault(); e.stopImmediatePropagation(); flash(); }
        };
        window.addEventListener('keydown', onKey, true);
        window.addEventListener('keyup', onKey, true);
        // touchend, mouseup, click — тоже: ими движок будит звук (WebAudio), а касание в первые 0,6 с экран не снимает
        for (const type of ['pointerdown', 'mousedown', 'touchstart', 'touchend', 'mouseup', 'click', 'wheel', 'contextmenu']) {
            cover.addEventListener(type, (e) => { e.stopPropagation(); if (type !== 'wheel') e.preventDefault(); }, { passive: false });
        }
        // Касание двумя пальцами (setupTwoFingers) — «скрыть/вернуть» само: поднятый первым палец не должен снять экран раньше
        cover.addEventListener('pointerup', (e) => { e.stopPropagation(); if (!window.__rpgMulti && e.pointerId === finger) set(false); });
        // H, нажатая в библиотеке, пока игра открыта (фокус не в рамке), приходит сюда сообщением
        window.addEventListener('message', (e) => {
            if (e.source === window.parent && e.data && e.data.type === 'rpg:quiet-toggle') set(!on);
            // Замок библиотеки (frontend/src/privacy.js): заперли — именно «скрыть», а не «переключить», сколько бы раз ни попросили
            if (e.source === window.parent && e.data && e.data.type === 'rpg:quiet-set') set(!!e.data.on);
        });
        addMenuItem({ id: '_sys_hide', icon: 'hide', label: T.hide, onClick: () => set(true) });
        window.__rpgPanic = { set, isOn: () => on, deaf };
        // Библиотека просит прятать игру, когда её сворачивают (Настройки → «Прятать, когда сворачиваю»: в адресе hide=1):
        // в списке приложений телефона и вернувшись — тёмный экран, а не сцена
        let onLeave = false;
        try { onLeave = new URLSearchParams(location.search).get('hide') === '1'; } catch (e) { /* без адреса */ }
        if (onLeave) document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') set(true); });
    }

    // ============================================================================
    // ДВА ПАЛЬЦА НА ТЕЛЕФОНЕ: короткое касание — «скрыть» (как H), щипок — картинка игры крупнее
    // ============================================================================
    // Пороги те же, что в frontend/src/twoFinger.js (окна библиотеки): второй палец лёг не позже 150 мс после первого, оба
    // подняты не позже 350 мс после второго, сдвиг меньше 12 px. Движение больше порога — уже щипок или сдвиг, не касание.
    // Второй палец и движение двух пальцев до игры не идут (первый палец игра уже видела — при поднятии его касание
    // «дальше» по реплике гасит __rpgMulti: setupTapToRead видит второй палец и не листает). Растёт сам холст (applyScale,
    // __rpgView), всё привязанное к холсту считается по его getBoundingClientRect; 1× ровно, если свели ниже ~1,05
    function setupTwoFingers() {
        if (!HAS_TOUCH) return;
        const GAP_MS = 150, UP_MS = 350, MOVE_PX = 12, MAX_Z = 3, SNAP_Z = 1.05;
        const view = window.__rpgView = { z: 1, tx: 0, ty: 0 };
        const refit = () => { if (window.__rpgRefit) window.__rpgRefit(); };
        const reset = () => {
            if (view.z === 1 && !view.tx && !view.ty) return;
            view.z = 1; view.tx = 0; view.ty = 0;
            refit();
        };
        window.__rpgZoomReset = reset;
        // Меню и панели — картинку под ними не щиплют и не двигают, но «скрыть» работает и поверх них: кто-то вошёл как раз тогда, когда
        // открыто меню. Поля ввода — совсем не наши; кнопки пульта нажимают двумя пальцами сразу (бег + «ОК»),
        // это не «скрыть» и не щипок
        const OWN = '#_sys_menu_container, #_fps_monitor, #_spike_panel, #_cheats, #_keys_panel, #_codehelp, #_whois, #_near, #_trade, #_trade_card, #_map_note, input, textarea, select';
        const BUTTONS = '._btn, #_stick, #_btn_keys, ._key';
        const FIELDS = 'input, textarea, select';
        const dist = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
        // Слои, что встают по холсту в момент показа («Кто есть кто», «?» у кода, подсказки): при увеличении они оказались бы
        // мимо картинки. Пока такой слой открыт — картинка 1×, щипок её не увеличивает; открылся при увеличении — возвращаем 1×
        const LAYERS = '#_whois, #_codehelp, #_hints._open';
        const layerOpen = () => [...document.querySelectorAll(LAYERS)].some((el) => el.getClientRects().length > 0);
        let g = null;
        let multiOff = 0;
        const multi = (on) => {
            clearTimeout(multiOff);
            if (on) { window.__rpgMulti = true; window.__rpgMultiAt = performance.now(); }
            // С запасом: pointerup последнего пальца на iOS может прийти после touchend
            else multiOff = setTimeout(() => { window.__rpgMulti = false; }, 60);
        };
        const onStart = (e) => {
            if (window.__rpgReplay) return;
            const now = performance.now();
            const t = e.target && e.target.closest ? e.target : null;
            // Оба пальца иногда приходят одним событием (touches = 2, changedTouches = 2) — это тоже начало жеста
            if (e.touches.length === 1 || (e.touches.length === 2 && e.changedTouches.length === 2)) {
                g = { first: now, second: 0, at: new Map(), dead: false, moved: false, still: true, own: false, free: true, d0: 0, m0: null, z0: 1, tx0: 0, ty0: 0 };
                multi(false);
            }
            if (!g) return;
            if (t && t.closest(FIELDS)) g.still = false;
            if (!g.still) return;
            if (t && t.closest(OWN)) g.own = true;
            if (t && t.closest(BUTTONS)) { g.dead = true; g.free = false; }
            for (const p of e.changedTouches) g.at.set(p.identifier, { x: p.clientX, y: p.clientY });
            if (e.touches.length > 2) g.dead = true;
            if (e.touches.length >= 2) {
                // Палец давно лежит на джойстике или кнопке, а другой нажал пункт или ответ — это не жест, нажатие не отменяем
                if (g.free || now - g.first <= GAP_MS) multi(true);
                if (!g.second) {
                    const a = e.touches[0], b = e.touches[1];
                    g.second = now;
                    g.d0 = dist(a, b) || 1;
                    g.m0 = { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 };
                    g.z0 = view.z; g.tx0 = view.tx; g.ty0 = view.ty;
                    if (now - g.first > GAP_MS) g.dead = true;
                }
                if (g.free && !g.own) e.stopImmediatePropagation();
            }
        };
        const onMove = (e) => {
            if (window.__rpgReplay) return;
            if (!g || !g.still || !g.second || e.touches.length !== 2) return;
            if (!g.free) return;
            // Игра двумя пальцами не управляется: их движение ей не нужно (пока лежит один палец — как было)
            if (!g.own) e.stopImmediatePropagation();
            const a = e.touches[0], b = e.touches[1];
            const d = dist(a, b);
            if (!g.moved) {
                for (const p of e.changedTouches) {
                    const o = g.at.get(p.identifier);
                    if (o && Math.hypot(p.clientX - o.x, p.clientY - o.y) > MOVE_PX) g.moved = true;
                }
                if (Math.abs(d - g.d0) > MOVE_PX) g.moved = true;
                if (!g.moved) return;
                g.dead = true;
            }
            if (g.own) return;
            // Под тёмным экраном «скрыть» приближать нечего
            if (window.__rpgPanic && window.__rpgPanic.isOn()) return;
            if (layerOpen()) { reset(); return; }
            // Точка картинки под серединой между пальцами в начале жеста остаётся под серединой — отсюда и приближение, и сдвиг
            let z = Math.min(MAX_Z, Math.max(1, g.z0 * d / g.d0));
            if (z < SNAP_Z) z = 1;
            const mx = (a.clientX + b.clientX) / 2, my = (a.clientY + b.clientY) / 2;
            const ax = (g.m0.x - g.tx0) / g.z0, ay = (g.m0.y - g.ty0) / g.z0;
            view.z = z;
            view.tx = z === 1 ? 0 : mx - z * ax;
            view.ty = z === 1 ? 0 : my - z * ay;
            refit();
        };
        const onEnd = (e) => {
            if (window.__rpgReplay || !g) return;
            if (e.type === 'touchcancel') g.dead = true;
            if (e.touches.length) return;
            const { first, second, dead, still, free } = g;
            const tap = still && free && !dead && second > 0 && g.at.size === 2 && performance.now() - second <= UP_MS;
            g = null;
            multi(false);
            if (!tap || !window.__rpgPanic || window.__rpgPanic.deaf(first)) return;
            window.__rpgPanic.set(!window.__rpgPanic.isOn());
            // Нажатие, которое браузер досочинит из этого жеста, не должно ничего нажать
            const swallow = (c) => { c.preventDefault(); c.stopPropagation(); };
            window.addEventListener('click', swallow, { capture: true, once: true });
            setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 400);
        };
        const opts = { capture: true, passive: true };
        window.addEventListener('touchstart', onStart, opts);
        window.addEventListener('touchmove', onMove, opts);
        window.addEventListener('touchend', onEnd, opts);
        window.addEventListener('touchcancel', onEnd, opts);
        // Ходьба по карте без реплики, меню и боя — картинка видна целиком, приближение больше не нужно
        setInterval(() => {
            if (view.z === 1) return;
            if (layerOpen()) { reset(); return; }
            if (g) return;
            try {
                if (SceneManager._scene instanceof Scene_Map && !$gameMessage.isBusy() && !$gameMap.isEventRunning() && ($gamePlayer.isMoving() || Input.dir4 > 0)) reset();
            } catch (err) { /* движок ещё не загружен */ }
        }, 300);
    }

    // ============================================================================
    // «ИГРАТЬ ВМЕСТЕ»: пункт меню ⚙ и связь с together-host.js
    // ============================================================================
    // Пункт открывает панель «Играть вместе» в библиотеке (GameFrame, rpg:tg-open). Сам код хозяина (картинка и звук гостям, их
    // нажатия, правила комнаты) — в together-host.js: грузим его по первому гостю, и игре, которую никто не смотрит, он ничего не
    // стоит. Что пришло от рамки раньше (как искать дорогу, правила), ждёт в очереди: файл разберёт её сам, сразу при запуске
    function setupTogether() {
        if (!FRAMED) return;
        addMenuItem({ id: '_sys_together', icon: 'together', label: T.together, onClick: () => { closeMenu(); window.parent.postMessage({ type: 'rpg:tg-open' }, '*'); } });
        window.__rpgTgQueue = [];
        let loading = false;
        window.addEventListener('message', (e) => {
            if (e.source !== window.parent || !e.data || e.data.type !== 'rpg:tg' || window.__rpgTogether) return;
            const queue = window.__rpgTgQueue;
            if (!queue) return;
            // Комната кончилась, а гостей так и не было — помнить нечего
            if (e.data.what === 'end') { queue.length = 0; return; }
            queue.push(e.data);
            if (queue.length > 200) queue.shift();
            // Файл грузим по первому гостю и когда панель спрашивает, подойдёт ли «Вдвоём» (caps?): ответить может только он
            if (loading || (e.data.what !== 'peer' && e.data.what !== 'caps?')) return;
            loading = true;
            const script = document.createElement('script');
            script.src = '/together-host.js?v=' + encodeURIComponent(__rpgFixesV);
            script.onerror = () => { loading = false; };
            document.head.appendChild(script);
        });
        // Саму панель рисует рамка (frontend togetherDock.js), но на телефоне ей нужно место, как любой нашей: rpg:tg-panel с place
        // ('bottom' | 'right', '' — не нужно) кладёт её в место П. Картинка уходит из-под неё, прежняя панель закрывается; открыли
        // другую или ушли «назад» — закрывается она (rpg:tg-close, all). h — высота шторки на экране
        const place = window.__rpgPanel;
        let byFrame = false;
        // Закрыли её здесь, а рамка об этом ещё не знает: её просьба, посланная до этого, отняла бы место у открытой панели
        let dropped = false;
        const leave = () => {
            if (byFrame) return;
            dropped = true;
            window.parent.postMessage({ type: 'rpg:tg-close', all: true }, '*');
        };
        window.addEventListener('message', (e) => {
            if (e.source !== window.parent || !e.data || e.data.type !== 'rpg:tg-panel') return;
            const h = Number(e.data.h) > 0 ? Number(e.data.h) : -1;
            if (!e.data.place) {
                dropped = false;
                byFrame = true;
                if (place.has('together')) place.close();
                byFrame = false;
            } else if (!dropped) {
                if (e.data.place === 'right') closeMenu();
                if (!place.has('together')) place.open({ owner: 'together', h, leave });
                else if (h > 0) place.size('together', h);
            }
        });
        // Рамка просит место, только когда знает, что эта страница игры его даёт
        window.parent.postMessage({ type: 'rpg:place' }, '*');
    }

    // ============================================================================
    // «ПРИЗРАКИ»: загрузка api/public/ghosts.js, когда человек включил их в Настройках
    // ============================================================================
    // Сам код (другие люди этой же игры и карты полупрозрачными героями с ником) — в ghosts.js и грузится только по просьбе
    // рамки: игре, где призраки выключены, он ничего не стоит. Рамка отвечает на «ready» тем, что выбрал человек на этом устройстве
    function setupGhosts() {
        if (!FRAMED) return;
        let loading = false;
        window.addEventListener('message', (e) => {
            if (e.source !== window.parent || !e.data || e.data.type !== 'rpg:gh' || e.data.what !== 'on' || window.__rpgGhosts || loading) return;
            loading = true;
            const script = document.createElement('script');
            script.src = '/ghosts.js?v=' + encodeURIComponent(__rpgFixesV);
            script.onerror = () => { loading = false; };
            document.head.appendChild(script);
        });
        try { window.parent.postMessage({ type: 'rpg:gh', what: 'ready' }, '*'); } catch (e) { /* рамки нет */ }
        // Тексты слою ghosts.js: по префиксам, а не по одному. nearby, а не near: у UI_TEXT уже есть near_label и near_hint («Сцена рядом»)
        window.__rpgGhostsText = { emote: T.emote, emote_names: T.emote_names, close: T.close };
        for (const k of Object.keys(T)) if (/^(trade_|note_|nearby|phrases$|st_names$|goal_steps$|trade$)/.test(k)) window.__rpgGhostsText[k] = T[k];
        // Короткое сообщение в столбике под ⚙ (его место считает colTop) — слою для «Аня тоже в этой игре»
        window.__rpgNote = (text, ms) => gameNote(text, ms);
        // «Рядом» в меню ⚙ — только пока слой призраков загружен и в игре есть комната; панель рисует ghosts.js. Телефон: вход —
        // круглая кнопка рядом с ⚙, строки в меню нет (справа лёжа уже восемь строк)
        addMenuItem({
            id: '_sys_near', icon: 'near', label: T.nearby,
            hidden: () => !(window.__rpgGhostsApi && window.__rpgGhostsApi.nearAvail() && !window.__rpgGhostsApi.nearButton()),
            onClick: () => { closeMenu(); window.__rpgGhostsApi.nearToggle(); },
        });
    }

    // Нажатие мимо «Рядом» закрывает панель и до игры не доходит: раньше им же герой шёл туда, куда щёлкнули, а на телефоне панель
    // не закрывалась вовсе. По нашим кнопкам и полям самой игры нажатие идёт им, по джойстику — тоже (кроме реплики: там касание
    // джойстика — «дальше»). Слушаем здесь, а не в ghosts.js: он грузится после запуска, и касания по игре съел бы перехватчик
    // (setupTouchModeToggle). Нажатие забираем раньше «касание — дальше» (setupTapToRead), а события касания — возвращённой
    // функцией уже после setupTwoFingers: «скрыть» двумя пальцами работает и при открытой панели
    function setupNearOutside() {
        let until = 0;   // 0 — не держим, Infinity — нажатие ещё идёт, время — хвост после него: мышь и щелчок приходят следом
        const stop = (e) => { e.stopImmediatePropagation(); if (e.cancelable) e.preventDefault(); };
        const eat = (e) => {
            if (!until || window.__rpgReplay) return;
            if (Date.now() > until) { until = 0; return; }
            if (e.isPrimary && /^pointer(up|cancel)$/.test(e.type)) until = Date.now() + 450;
            stop(e);
        };
        const listen = (types, fn) => types.forEach((t) => window.addEventListener(t, fn, { capture: true, passive: false }));
        const shown = () => !!window.__rpgGhostsApi && window.__rpgGhostsApi.nearShown();
        const at = (e, sel) => !!(e.target && e.target.closest && e.target.closest(sel));
        const ours = (e) => (at(e, '#_stick_zone, #_stick') ? !talking() : at(e, `${OUR_UI}, ${OUR_LAYERS}`) || isGameControl(e.target));
        listen(['pointerdown'], (e) => {
            if (window.__rpgReplay) return;
            if (!e.isPrimary) { eat(e); return; }
            until = 0;
            if (!shown() || at(e, '#_near, #_near_btn')) return;
            const own = ours(e);
            // «Рядом» полосой справа: «Взять» в просьбе или «×» у цели нажимают, не закрывая её. Закройся она — картинка поехала бы на
            // место, и плашка, что стоит по её середине, ушла бы из-под пальца раньше щелчка
            if (own && document.documentElement.classList.contains('_rpg_pstrip')) return;
            // Двойное касание вкладки: окно от первого переехало, второе пришлось на картинку — это не «мимо», панель остаётся
            if (own || !window.__rpgGhostsApi.nearMoved()) window.__rpgGhostsApi.nearClose();
            // Панель закрыло это самое касание — оно не второе: по «скрыть» прячет сразу
            if (own) { freeAt = -Infinity; return; }
            until = Infinity;
            eat(e);
        });
        listen(['pointermove', 'pointerup', 'pointercancel', 'mousedown', 'mousemove', 'mouseup', 'click', 'contextmenu'], (e) => {
            eat(e);
            // Второе касание легло ещё на вкладку, а мышь и щелчок от него пришли, когда окно уже уехало
            if (!window.__rpgReplay && shown() && window.__rpgGhostsApi.nearMoved() && !ours(e)) stop(e);
        });
        return () => listen(['touchstart', 'touchmove', 'touchend', 'touchcancel'], (e) => {
            // Один палец листает список, второй задел картинку: два касания для движка — «отмена», и открылось бы меню игры. Панель
            // остаётся, касание пропадает. Оба пальца по игре («скрыть», щипок) сюда не попадают: первый уже закрыл панель
            if (!window.__rpgReplay && e.touches.length > 1 && shown() && !ours(e)) stop(e); else eat(e);
        });
    }

    // ============================================================================
    // 7. ЧИСТОЕ АУДИО + AUTO-FALLBACK + ЗАЩИТА ОТ АВТО-МУТА ПРИ СНЕ
    // ============================================================================
    // Для проверки, умеет ли браузер Ogg (см. ниже): 100 мс тишины, Vorbis 8 кГц моно.
    // Короче нельзя: из одного пакета Vorbis звука не получается, и Chromium отвечает
    // «не могу декодировать», хотя Ogg умеет
    const OGG_PROBE = 'T2dnUwACAAAAAAAAAAAAAAAAAAAAAOEUWLYBHgF2b3JiaXMAAAAAAUAfAAAAAAAAgFcAAAAAAACZAU9nZ1MAAAAAAAAAAAAAAAAAAAEAAADSMjkZCzD///////////+1A3ZvcmJpcwYAAABmZm1wZWcBAAAAFgAAAGVuY29kZXI9TGF2YyBsaWJ2b3JiaXMBBXZvcmJpcxJCQ1YBAAABAAxSFCElGVNKYwiVUlIpBR1jUFtHHWPUOUYhZBBTiEkZpXtPKpVYSsgRUlgpRR1TTFNJlVKWKUUdYxRTSCFT1jFloXMUS4ZJCSVsTa50FkvomWOWMUYdY85aSp1j1jFFHWNSUkmhcxg6ZiVkFDpGxehifDA6laJCKL7H3lLpLYWKW4q91xpT6y2EGEtpwQhhc+211dxKasUYY4wxxsXiUyiC0JBVAAABAABABAFCQ1YBAAoAAMJQDEVRgNCQVQBABgCAABRFcRTHcRxHkiTLAkJDVgEAQAAAAgAAKI7hKJIjSZJkWZZlWZameZaouaov+64u667t6roOhIasBADIAAAYhiGH3knMkFOQSSYpVcw5CKH1DjnlFGTSUsaYYoxRzpBTDDEFMYbQKYUQ1E45pQwiCENInWTOIEs96OBi5zgQGrIiAIgCAACMQYwhxpBzDEoGIXKOScggRM45KZ2UTEoorbSWSQktldYi55yUTkompbQWUsuklNZCKwUAAAQ4AAAEWAiFhqwIAKIAABCDkFJIKcSUYk4xh5RSjinHkFLMOcWYcowx6CBUzDHIHIRIKcUYc0455iBkDCrmHIQMMgEAAAEOAAABFkKhISsCgDgBAIMkaZqlaaJoaZooeqaoqqIoqqrleabpmaaqeqKpqqaquq6pqq5seZ5peqaoqp4pqqqpqq5rqqrriqpqy6ar2rbpqrbsyrJuu7Ks256qyrapurJuqq5tu7Js664s27rkearqmabreqbpuqrr2rLqurLtmabriqor26bryrLryratyrKua6bpuqKr2q6purLtyq5tu7Ks+6br6rbqyrquyrLu27au+7KtC7vourauyq6uq7Ks67It67Zs20LJ81TVM03X9UzTdVXXtW3VdW1bM03XNV1XlkXVdWXVlXVddWVb90zTdU1XlWXTVWVZlWXddmVXl0XXtW1Vln1ddWVfl23d92VZ133TdXVblWXbV2VZ92Vd94VZt33dU1VbN11X103X1X1b131htm3fF11X11XZ1oVVlnXf1n1lmHWdMLqurqu27OuqLOu+ruvGMOu6MKy6bfyurQvDq+vGseu+rty+j2rbvvDqtjG8um4cu7Abv+37xrGpqm2brqvrpivrumzrvm/runGMrqvrqiz7uurKvm/ruvDrvi8Mo+vquirLurDasq/Lui4Mu64bw2rbwu7aunDMsi4Mt+8rx68LQ9W2heHVdaOr28ZvC8PSN3a+AACAAQcAgAATykChISsCgDgBAAYhCBVjECrGIIQQUgohpFQxBiFjDkrGHJQQSkkhlNIqxiBkjknIHJMQSmiplNBKKKWlUEpLoZTWUmotptRaDKG0FEpprZTSWmopttRSbBVjEDLnpGSOSSiltFZKaSlzTErGoKQOQiqlpNJKSa1lzknJoKPSOUippNJSSam1UEproZTWSkqxpdJKba3FGkppLaTSWkmptdRSba21WiPGIGSMQcmck1JKSamU0lrmnJQOOiqZg5JKKamVklKsmJPSQSglg4xKSaW1kkoroZTWSkqxhVJaa63VmFJLNZSSWkmpxVBKa621GlMrNYVQUgultBZKaa21VmtqLbZQQmuhpBZLKjG1FmNtrcUYSmmtpBJbKanFFluNrbVYU0s1lpJibK3V2EotOdZaa0ot1tJSjK21mFtMucVYaw0ltBZKaa2U0lpKrcXWWq2hlNZKKrGVklpsrdXYWow1lNJiKSm1kEpsrbVYW2w1ppZibLHVWFKLMcZYc0u11ZRai621WEsrNcYYa2415VIAAMCAAwBAgAlloNCQlQBAFAAAYAxjjEFoFHLMOSmNUs45JyVzDkIIKWXOQQghpc45CKW01DkHoZSUQikppRRbKCWl1losAACgwAEAIMAGTYnFAQoNWQkARAEAIMYoxRiExiClGIPQGKMUYxAqpRhzDkKlFGPOQcgYc85BKRljzkEnJYQQQimlhBBCKKWUAgAAChwAAAJs0JRYHKDQkBUBQBQAAGAMYgwxhiB0UjopEYRMSielkRJaCylllkqKJcbMWomtxNhICa2F1jJrJcbSYkatxFhiKgAA7MABAOzAQig0ZCUAkAcAQBijFGPOOWcQYsw5CCE0CDHmHIQQKsaccw5CCBVjzjkHIYTOOecghBBC55xzEEIIoYMQQgillNJBCCGEUkrpIIQQQimldBBCCKGUUgoAACpwAAAIsFFkc4KRoEJDVgIAeQAAgDFKOSclpUYpxiCkFFujFGMQUmqtYgxCSq3FWDEGIaXWYuwgpNRajLV2EFJqLcZaQ0qtxVhrziGl1mKsNdfUWoy15tx7ai3GWnPOuQAA3AUHALADG0U2JxgJKjRkJQCQBwBAIKQUY4w5h5RijDHnnENKMcaYc84pxhhzzjnnFGOMOeecc4wx55xzzjnGmHPOOeecc84556CDkDnnnHPQQeicc845CCF0zjnnHIQQCgAAKnAAAAiwUWRzgpGgQkNWAgDhAACAMZRSSimllFJKqKOUUkoppZRSAiGllFJKKaWUUkoppZRSSimllFJKKaWUUkoppZRSSimllFJKKaWUUkoppZRSSimllFJKKaWUUkoppZRSSimllFJKKaWUUkoppZRSSimllFJKKaWUUkoppZRSSimllFJKKaWUUkoppZRSSimVUkoppZRSSimllFJKKaUAIN8KBwD/BxtnWEk6KxwNLjRkJQAQDgAAGMMYhIw5JyWlhjEIpXROSkklNYxBKKVzElJKKYPQWmqlpNJSShmElGILIZWUWgqltFZrKam1lFIoKcUaS0qppdYy5ySkklpLrbaYOQelpNZaaq3FEEJKsbXWUmuxdVJSSa211lptLaSUWmstxtZibCWlllprqcXWWkyptRZbSy3G1mJLrcXYYosxxhoLAOBucACASLBxhpWks8LR4EJDVgIAIQEABDJKOeecgxBCCCFSijHnoIMQQgghREox5pyDEEIIIYSMMecghBBCCKGUkDHmHIQQQgghhFI65yCEUEoJpZRSSucchBBCCKWUUkoJIYQQQiillFJKKSGEEEoppZRSSiklhBBCKKWUUkoppYQQQiillFJKKaWUEEIopZRSSimllBJCCKGUUkoppZRSQgillFJKKaWUUkooIYRSSimllFJKCSWUUkoppZRSSikhlFJKKaWUUkoppQAAgAMHAIAAI+gko8oibDThwgMQAAAAAgACTACBAYKCUQgChBEIAAAAAAAIAPgAAEgKgIiIaOYMDhASFBYYGhweICIkAAAAAAAAAAAAAAAABE9nZ1MABCADAAAAAAAAAAAAAAIAAAB1uGc9BQEBAQEBAAAAAAA=';

    function setupSecureAudio() {
        if (typeof AudioManager !== 'undefined' && !AudioManager.__SafeCheckPatched) {
            AudioManager.__SafeCheckPatched = true; 
            const orig = AudioManager.checkErrors; 
            AudioManager.checkErrors = function () { try { if (orig) orig.apply(this, arguments); } catch (e) {} };
        }

        // Блок decTimer отсюда удален, чтобы не ломать картинки!

        // --- Формат звука: Ogg или m4a ---
        // Звук в играх — Ogg. Safari научился его играть только в iOS 18.4, и «умею» от
        // тега <audio> ещё не значит, что умеет Web Audio, через который звучат игры.
        // Поэтому проверяем по-настоящему: декодируем крошечный Ogg (2,6 КБ тишины).
        // Это миллисекунды — проверка заканчивается раньше, чем игра попросит первый звук.
        // Умеет — игра получает свой Ogg как есть. Не умеет (iPhone до iOS 18.4, старые Mac):
        // MV просит .m4a (сервер отдаст готовый или перекодирует), а MZ разбирает Ogg
        // своим встроенным декодером. Раньше формат угадывал сервер по User-Agent: iPhone
        // всегда получал перекодированный m4a — каждая мелодия в первый раз ждала FFmpeg,
        // а MZ на старых iOS получал m4a вместо Ogg для своего декодера и молчал
        const oggAudio = { ok: false };
        try { oggAudio.ok = !!document.createElement('audio').canPlayType('audio/ogg; codecs="vorbis"'); } catch (_) {}
        if (oggAudio.ok) {
            try {
                const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
                const bytes = Uint8Array.from(atob(OGG_PROBE), (c) => c.charCodeAt(0));
                const fail = () => { oggAudio.ok = false; };
                const p = new OAC(1, 1, 22050).decodeAudioData(bytes.buffer, () => {}, fail);
                if (p && p.catch) p.catch(fail);
            } catch (_) { oggAudio.ok = false; }
        }
        window.__rpgOggAudio = oggAudio;

        const formatTimer = setInterval(() => {
            if (typeof WebAudio !== 'undefined' && typeof AudioManager !== 'undefined') {
                if (typeof Utils !== 'undefined' && Utils.RPGMAKER_NAME === 'MZ') {
                    // MZ всегда просит .ogg и сам решает, декодировать ли его своим декодером
                    Utils.canPlayOgg = () => oggAudio.ok;
                } else {
                    // MV на телефонах по умолчанию просит .m4a, а в сборках для Windows
                    // его обычно нет — поэтому Ogg всегда, когда браузер его умеет
                    WebAudio.canPlayOgg = () => oggAudio.ok;
                    AudioManager.audioFileExt = () => (oggAudio.ok ? '.ogg' : '.m4a');
                }
                clearInterval(formatTimer);
            }
        }, 50);

        // 🔥 ОТКЛЮЧАЕМ ВСТРОЕННЫЙ АВТО-МУТ ДВИЖКА ПРИ СВОРАЧИВАНИИ
        // Игра больше не будет пытаться плавно затушить звук (из-за чего он ломался после сна)
        const blurTimer = setInterval(() => {
            if (typeof WebAudio !== 'undefined') {
                if (WebAudio._onHide) WebAudio._onHide = function() {}; 
                if (WebAudio._onShow) WebAudio._onShow = function() {}; 
                if (WebAudio._shouldMuteOnHide) WebAudio._shouldMuteOnHide = function() { return false; }; 
                if (typeof AudioManager !== 'undefined' && AudioManager.shouldMuteOnFocus) {
                    AudioManager.shouldMuteOnFocus = function() { return false; };
                }
                clearInterval(blurTimer);
            }
        }, 50);

        // Свернули игру — звук на паузу, вернулись — дальше. Сам движок плавно глушил звук при
        // сворачивании, но после сна телефона звук из-за этого ломался, и приглушение выключено
        // (выше) — свёрнутая игра так и играла. Пауза самого звука — без затуханий; если после сна
        // он не проснётся сам, разбудит касание (forceAudioWakeUp). На компьютере — тоже: раньше
        // голоса из свёрнутой вкладки звучали на всю комнату
        {
            let pausedByUs = false;
            document.addEventListener('visibilitychange', () => {
                const ctx = typeof WebAudio !== 'undefined' && WebAudio._context;
                if (!ctx) return;
                if (document.hidden) {
                    if (ctx.state === 'running') { pausedByUs = true; ctx.suspend().catch(() => {}); }
                } else if (pausedByUs) {
                    pausedByUs = false;
                    // Под «Скрыть» (H или само при сворачивании) звук вернёт само «Скрыть», когда его снимут
                    if (!(window.__rpgPanic && window.__rpgPanic.isOn())) ctx.resume().catch(() => {});
                }
            });
        }

        // 4) УМНЫЙ АВТО-FALLBACK (С ожиданием пробуждения)
        const fallbackTimer = setInterval(() => {
            if (typeof WebAudio !== 'undefined') {
                clearInterval(fallbackTimer);
                
                if (window.fetch && !window.__fetchAudioPatched) {
                    window.__fetchAudioPatched = true;
                    const origFetch = window.fetch;
                    window.fetch = async function(...args) {
                        let res;
                        try {
                            res = await origFetch(...args);
                        } catch (e) {
                            if (e.name === 'AbortError' || (e.message && e.message.toLowerCase().includes('aborted'))) {
                                await new Promise(resolve => {
                                    const handler = () => { if (!document.hidden) { document.removeEventListener('visibilitychange', handler); resolve(); } };
                                    if (document.hidden) document.addEventListener('visibilitychange', handler); else resolve();
                                });
                                return window.fetch(...args);
                            }
                            throw e;
                        }
                        
                        if (!res.ok && typeof args[0] === 'string' && args[0].match(/\.(ogg|rpgmvo)$/i)) {
                            const fbUrl = args[0].replace(/\.ogg$/i, '.m4a').replace(/\.rpgmvo$/i, '.rpgmvm');
                            try { const fbRes = await origFetch(fbUrl, args[1]); if (fbRes.ok) return fbRes; } catch(e) {}
                        }
                        return res;
                    };
                }

                // Дальше — правки класса звука MV и MZ. WebAudio-объект без класса (своя сборка на HTML, плагин) ронял эту
                // проверку: TypeError в журнале ошибок игры, хотя со звуком всё было в порядке
                if (typeof WebAudio !== 'function') return;
                if (WebAudio.prototype._load && !WebAudio.prototype.__loadPatched) {
                    WebAudio.prototype.__loadPatched = true;
                    WebAudio.prototype._load = function(url) {
                        const self = this;
                        const encrypted = typeof Decrypter !== 'undefined' && Decrypter.hasEncryptedAudio;
                        // Шифрованный звук для браузера без Ogg просим обычным .m4a: сервер
                        // сам расшифрует и перекодирует. Раньше просили .rpgmvm, которого
                        // в сборках для Windows нет, — и на старых iPhone было тихо
                        const plainM4a = encrypted && !oggAudio.ok && /\.m4a$/i.test(url);
                        const finalUrl = encrypted && !plainM4a ? Decrypter.extToEncryptExt(url) : url;
                        const onLoad = (x) => {
                            if (!plainM4a) return self._onXhrLoad(x);
                            // Ответ уже расшифрован. _onXhrLoad смотрит на флаг сразу, ещё до
                            // декодирования, — на это время его и снимаем
                            Decrypter.hasEncryptedAudio = false;
                            try { self._onXhrLoad(x); } finally { Decrypter.hasEncryptedAudio = true; }
                        };
                        const get = (u, ok, bad) => {
                            const xhr = new XMLHttpRequest();
                            xhr.open('GET', u);
                            xhr.responseType = 'arraybuffer';
                            xhr.onload = () => (xhr.status < 400 ? ok(xhr) : bad(xhr.status));
                            xhr.onerror = () => bad(0);
                            xhr.send();
                        };
                        // Не загрузился — ещё раз (audioFailed). Раньше MV здесь сам пробовал
                        // снова, а эта замена его загрузки — нет, и мелодия молчала
                        const failed = (status) => audioFailed(self, () => self._load(url), status >= 400 && status < 500);
                        get(finalUrl, onLoad, (status) => {
                            // Нет .ogg — может, есть .m4a
                            if (status >= 400 && status < 500 && /\.(ogg|rpgmvo)$/i.test(finalUrl)) {
                                get(finalUrl.replace(/\.ogg$/i, '.m4a').replace(/\.rpgmvo$/i, '.rpgmvm'), (x) => self._onXhrLoad(x), failed);
                            } else failed(status);
                        });
                    };
                }

                // MZ грузит звук сам, нам — только узнать, что не вышло, и ответ сервера
                if (!WebAudio.prototype._load && WebAudio.prototype._onError && WebAudio.prototype.retry && !WebAudio.prototype.__retryPatched) {
                    WebAudio.prototype.__retryPatched = true;
                    const onFetch = WebAudio.prototype._onFetch;
                    if (onFetch) WebAudio.prototype._onFetch = function(response) {
                        this.__rpgStatus = response ? response.status : 0;
                        return onFetch.apply(this, arguments);
                    };
                    const onError = WebAudio.prototype._onError;
                    WebAudio.prototype._onError = function() {
                        onError.apply(this, arguments);
                        const status = this.__rpgStatus || 0;
                        this.__rpgStatus = 0;
                        audioFailed(this, () => {
                            // Недокачанное в прошлый раз с новым не склеиваем
                            try { this._removeNodes(); } catch (_) {}
                            this._data = null; this._fetchedSize = 0; this._fetchedData = []; this._buffers = []; this._totalTime = 0;
                            this.retry();
                        }, status >= 400 && status < 500);
                    };
                }
            }
        }, 50);

        // Звук не загрузился (сбой сети, телефон уснул посреди загрузки) — пробуем ещё через
        // 1, 3, 10 и 30 секунд, а дальше — как только вернутся сеть или экран. Раньше мелодия
        // молчала до следующей, а незагруженные фанфары не давали включиться и новой музыке:
        // движок ждёт их конца. Повторяем только музыку, фоновый звук и системные звуки: удар
        // или шаг, скачанные поздно, прозвучали бы невпопад. Фанфарам — одна попытка, дальше
        // без них: пусть вернётся музыка
        const AUDIO_RETRY_MS = [1000, 3000, 10000, 30000];
        const audioWaiting = new Map();   // звук → как загрузить его снова
        const audioRole = (b) => {
            if (typeof AudioManager === 'undefined' || !b) return null;
            const A = AudioManager;
            if (b === A._bgmBuffer || b === A._bgsBuffer) return 'music';
            if (b === A._meBuffer) return 'me';
            return (A._staticBuffers || []).includes(b) ? 'system' : null;
        };
        const reloadAudio = (b, reload) => {
            // Системный звук — только загрузить: нажатие, которое его ждало, давно прошло
            if (audioRole(b) === 'system') { try { b.stop(); } catch (_) {} }
            reload();
        };
        // missing — файла на сервере нет, повторять незачем
        function audioFailed(b, reload, missing) {
            const role = audioRole(b);
            if (!role || b.__rpgRetryAt) return;
            const tries = b.__rpgTries || 0;
            const delays = role === 'me' ? AUDIO_RETRY_MS.slice(0, 1) : AUDIO_RETRY_MS;
            if (missing || tries >= delays.length) {
                if (role === 'me') AudioManager.stopMe();
                else if (!missing) audioWaiting.set(b, reload);
                return;
            }
            b.__rpgTries = tries + 1;
            b.__rpgRetryAt = setTimeout(() => {
                b.__rpgRetryAt = 0;
                const now = audioRole(b);
                if (!now) return;
                if (!document.hidden) reloadAudio(b, reload);
                else if (now === 'me') AudioManager.stopMe();
                else audioWaiting.set(b, reload);   // экран погас — дождёмся его
            }, delays[tries]);
        }
        const retryWaiting = () => {
            if (document.hidden || !navigator.onLine) return;
            for (const [b, reload] of audioWaiting) {
                audioWaiting.delete(b);
                if (audioRole(b)) { b.__rpgTries = 0; reloadAudio(b, reload); }
            }
        };
        window.addEventListener('online', retryWaiting);
        document.addEventListener('visibilitychange', retryWaiting);

        // 5) ЗВУК ВКЛЮЧАЕТСЯ С ПЕРВОГО КАСАНИЯ
        // Браузер не пускает звук, пока человек не коснулся страницы, а iPhone засчитывает
        // только конец касания — touchend или click, начало (touchstart) не считается.
        // Движок включает звук сам, но на телефоне касания по экрану до него не доходят:
        // их перехватывает setupTouchModeToggle. Поэтому включаем здесь, на window в фазе
        // захвата: этот слушатель ставится раньше перехватчика и раньше экранных кнопок.
        // Раньше тут слушались только touchstart и pointerdown, а пауза в 500 мс после
        // них отбрасывала click того же касания, — на iPhone звук не появлялся, пока
        // не нажмёшь экранную кнопку
        function forceAudioWakeUp() {
            const ctx = (typeof WebAudio !== 'undefined' && WebAudio._context) ? WebAudio._context : null;
            // 'interrupted' — iOS: звонок, Siri, выключенный экран
            // Звук на паузе держим мы сами («Скрыть», галерея над игрой; muteAll): иначе то же касание, которым скрыли, подняв палец,
            // включало бы музыку под тёмным экраном
            if (!ctx || mutes.size || ctx.state === 'running' || ctx.state === 'closed') return;
            try {
                ctx.resume().catch(() => {});
                // Пустой звук — старый способ отпереть его на iOS, для движков постарше
                const src = ctx.createBufferSource();
                src.buffer = ctx.createBuffer(1, 1, 22050);
                src.connect(ctx.destination);
                src.start(0);
            } catch (err) {}
        }

        ['touchstart', 'touchend', 'pointerdown', 'pointerup', 'mousedown', 'click', 'keydown'].forEach(ev => {
            window.addEventListener(ev, forceAudioWakeUp, { capture: true, passive: true });
        });

        // Видео со звуком iPhone тоже запускает только из касания. Но разрешение даётся
        // плееру, а не ролику: стоит один раз запустить плеер в касании — дальше он играет
        // сам. Плеер у движка один на все ролики, его и «разрешаем» первым касанием. Ролик,
        // который уже идёт без звука (начался до касания), этим касанием получает звук.
        // Только конец касания, клик и клавиша: начало касания iPhone не засчитывает
        function unlockVideo(e) {
            if (!e.isTrusted) return;
            // Ролики, которые начались до касания и идут без звука, получают звук. Каждым
            // касанием, а не только первым: плагины заводят для роликов свои плееры, и
            // каждому новому iPhone заново не даёт звук
            // Звук — только тем, кто ещё играет: остановленный ролик прошлой сцены Safari иначе запустил бы сам
            // Остановленных не выбрасываем: когда их запустят снова, play() вернёт звук сам (после касания)
            mutedState.touched = true;
            const shared = (typeof Graphics !== 'undefined' && Graphics._video) || (typeof Video !== 'undefined' && Video._element);
            mutedState.list = mutedState.list.filter(ref => {
                const muted = ref.deref();
                if (!muted) return false;
                // Общий плеер движка сам звук не вернёт, а ролик у него один на все сцены — ему звук всегда
                // «Без звука» владельца сильнее: ролик остаётся в списке, звук вернётся после выключения
                if (window.__rpgOwnerMute || (window.__rpgMuteWillOn && window.__rpgMuteWillOn(e))) return true;
                if ((!muted.paused && !muted.ended) || muted === shared) { muted.muted = false; mutedVideos.delete(muted); return false; }
                return true;
            });
            const v = (typeof Graphics !== 'undefined' && Graphics._video) || (typeof Video !== 'undefined' && Video._element);
            if (!v || v.__rpgUnlocked || !v.paused) return;
            v.__rpgUnlocked = true;
            try {
                const p = _originalVideoPlay.call(v);
                if (p && p.catch) p.catch(() => {});
                v.pause();
            } catch (_) {}
        }
        ['touchend', 'click', 'keydown'].forEach(ev => {
            window.addEventListener(ev, unlockVideo, { capture: true, passive: true });
        });

        document.addEventListener('visibilitychange', () => {
            if (!document.hidden) setTimeout(forceAudioWakeUp, 100);
        });
    }

    // ============================================================================
    // ФИКС КРАША СНИМКОВ ЭКРАНА (Броня на уровне движка RPG Maker)
    // ============================================================================
    const bitmapShieldTimer = setInterval(() => {
        // Ждем, пока движок загрузит класс Bitmap
        if (typeof Bitmap !== 'undefined' && Bitmap.prototype && Bitmap.prototype.getPixel) {
            clearInterval(bitmapShieldTimer);
            
            // 1. Защита функции getPixel (Часто ломается при определении клика по картинке)
            const origGetPixel = Bitmap.prototype.getPixel;
            Bitmap.prototype.getPixel = function(x, y) {
                x = (isFinite(x) && !isNaN(x)) ? Math.round(x) : 0;
                y = (isFinite(y) && !isNaN(y)) ? Math.round(y) : 0;
                try {
                    return origGetPixel.call(this, x, y);
                } catch(e) {
                    return '#000000'; // Возвращаем черный цвет при ошибке
                }
            };

            // 2. Защита функции getAlphaPixel (Проверка прозрачности)
            const origGetAlphaPixel = Bitmap.prototype.getAlphaPixel;
            Bitmap.prototype.getAlphaPixel = function(x, y) {
                x = (isFinite(x) && !isNaN(x)) ? Math.round(x) : 0;
                y = (isFinite(y) && !isNaN(y)) ? Math.round(y) : 0;
                try {
                    return origGetAlphaPixel.call(this, x, y);
                } catch(e) {
                    return 0; // Возвращаем полную прозрачность при ошибке
                }
            };
            
            // 3. Защита функции clearRect (Очистка экрана)
            const origClearRect = Bitmap.prototype.clearRect;
            Bitmap.prototype.clearRect = function(x, y, width, height) {
                x = (isFinite(x) && !isNaN(x)) ? Math.round(x) : 0;
                y = (isFinite(y) && !isNaN(y)) ? Math.round(y) : 0;
                width = (isFinite(width) && !isNaN(width)) ? Math.round(width) : 1;
                height = (isFinite(height) && !isNaN(height)) ? Math.round(height) : 1;
                try {
                    origClearRect.call(this, x, y, width, height);
                } catch(e) {}
            };

            console.log('[RPG Fixes] 🛡️ Броня Bitmap (getPixel/clearRect) активирована!');
        }
    }, 100);
    setTimeout(() => clearInterval(bitmapShieldTimer), 30000);

    // Картинка в MZ не загрузилась (сбой сети) — ещё две тихие попытки, через 1 и 3 секунды,
    // и только потом экран ошибки. MV так делает сам. Пока пробуем, игра ждёт, как при
    // обычной загрузке
    const imageRetryTimer = setInterval(() => {
        if (typeof Bitmap === 'undefined' || typeof Utils === 'undefined' || !Utils.RPGMAKER_NAME) return;
        clearInterval(imageRetryTimer);
        const P = Bitmap.prototype;
        if (Utils.RPGMAKER_NAME !== 'MZ' || typeof P.retry !== 'function' || typeof P._onError !== 'function' || P._onError.__rpg) return;
        const RETRY_MS = [1000, 3000];
        const onError = P._onError;
        P._onError = function() {
            const tries = this.__rpgTries || 0;
            if (tries < RETRY_MS.length && this._url && !this.__rpgGone) {
                this.__rpgTries = tries + 1;
                setTimeout(() => { if (!this.__rpgGone && this._loadingState === 'loading') this.retry(); }, RETRY_MS[tries]);
                return;
            }
            return onError.apply(this, arguments);
        };
        P._onError.__rpg = true;
        // Картинку уже выбросили — снова не грузим
        const destroy = P.destroy;
        P.destroy = function() { this.__rpgGone = true; return destroy.apply(this, arguments); };
    }, 20);
    setTimeout(() => clearInterval(imageRetryTimer), 30000);

    // ============================================================================
    // КАРТИНКИ БОЛЬШЕ ПРЕДЕЛА ВИДЕОКАРТЫ
    // ============================================================================
    // Анимация сцены — часто одна лента кадров на всю анимацию (PictureAnimation и похожие плагины): 15400×1000 при
    // кадре 700×1000 (Stone Post). Текстуру больше своего предела (MAX_TEXTURE_SIZE: 8192 или 16384) видеокарта не
    // берёт — картинка пропадает («texImage: Requested size … unsupported»), а десяток таких лент по 60 МБ выбивает
    // WebGL совсем («WebGL context was lost»). Такой ленте в видеокарту идёт только кадр на экране, вырезанный на свой
    // маленький холст; кадр сам больше предела (лента на экране целиком) — уменьшенный и растянутый обратно.
    // shortcut: только Sprite (картинки, персонажи); TilingSprite с такой лентой и рисование поверх уже вырезанной ленты
    // в MV (у PIXI v4 нет dirtyId) не учтены — если начнут попадаться
    function setupBigPictures() {
        const timer = setInterval(() => {
            if (typeof Sprite === 'undefined' || !Sprite.prototype._refresh || typeof Graphics === 'undefined' || typeof PIXI === 'undefined') return;
            const renderer = (Graphics.app && Graphics.app.renderer) || Graphics._renderer;
            if (!renderer) return;
            clearInterval(timer);
            const gl = renderer.gl;
            const max = gl && gl.getParameter(gl.MAX_TEXTURE_SIZE);
            if (!max) return;
            // Холст кадра больше не нужен. Текстура ещё смотрит на него (картинку у спрайта убрали) — сначала отвязываем
            const drop = (sprite) => {
                const cut = sprite.__bigCut;
                if (!cut) return;
                const tex = sprite.texture;
                if (tex && tex.baseTexture === cut.base) {
                    tex.baseTexture = sprite._bitmap ? sprite._bitmap.baseTexture : PIXI.Texture.EMPTY.baseTexture;
                    tex._updateID++;
                }
                cut.base.destroy();
                sprite.__bigCut = null;
            };
            let told = false;
            const refresh = Sprite.prototype._refresh;
            Sprite.prototype._refresh = function () {
                refresh.apply(this, arguments);
                const bmp = this._bitmap;
                const tex = this.texture;
                if (!bmp || !tex || !(bmp.width > max || bmp.height > max) || tex.baseTexture !== bmp.baseTexture) { drop(this); return; }
                const src = bmp._canvas || bmp.__canvas || bmp._image;
                const f = tex.frame;
                if (!src || !f || f.width < 1 || f.height < 1) {
                    if (!src && !told) { told = true; console.warn(`[RPG Fixes] Картинка ${bmp.width}×${bmp.height} больше предела видеокарты (${max}), а вырезать кадр не из чего`); }
                    return;
                }
                const k = Math.min(1, max / f.width, max / f.height);
                const w = Math.max(1, Math.floor(f.width * k));
                const h = Math.max(1, Math.floor(f.height * k));
                // Тот же кадр той же картинки — холст не перерисовываем (dirtyId растёт, когда игра рисует на ней)
                const key = `${f.x},${f.y},${f.width},${f.height},${bmp.baseTexture.dirtyId || 0}`;
                let cut = this.__bigCut;
                if (!cut || cut.w !== w || cut.h !== h) {
                    drop(this);
                    const canvas = document.createElement('canvas');
                    canvas.width = w;
                    canvas.height = h;
                    cut = this.__bigCut = { canvas, base: new PIXI.BaseTexture(canvas), w, h, key: '' };
                }
                if (cut.key !== key || cut.src !== src) {
                    const ctx = cut.canvas.getContext('2d');
                    ctx.clearRect(0, 0, w, h);
                    ctx.drawImage(src, f.x, f.y, f.width, f.height, 0, 0, w, h);
                    cut.base.update();
                    cut.key = key;
                    cut.src = src;
                }
                const size = new PIXI.Rectangle(0, 0, f.width, f.height);
                tex.baseTexture = cut.base;
                tex.frame = new PIXI.Rectangle(0, 0, w, h);
                tex.orig = size;
                tex._updateID++;
                if (!told) {
                    told = true;
                    console.log(`[RPG Fixes] Картинка ${bmp.width}×${bmp.height} больше предела видеокарты (${max}) — на экран идёт только кадр`);
                }
            };
            const destroy = Sprite.prototype.destroy;
            if (destroy) Sprite.prototype.destroy = function () { drop(this); return destroy.apply(this, arguments); };
        }, 50);
        setTimeout(() => clearInterval(timer), 30000);
    }

    // ============================================================================
    // ИНИЦИАЛИЗАЦИЯ
    // ============================================================================

    // ============================================================================
    // КОДОВЫЕ ЗАМКИ, «КТО ЕСТЬ КТО» И КЛАВИШИ ИГРЫ ДЛЯ «РАНЕЕ В ИГРЕ»
    // ============================================================================
    // Окно движка на странице: холст и его масштаб (растянутый, вписанный — getBoundingClientRect видит всё), место окна — его
    // worldTransform: окно имени и окно числа лежат то в слое окон, то внутри окна сообщения
    const pageRectOf = (win) => {
        try {
            const canvas = (typeof Graphics !== 'undefined' && Graphics._canvas) || document.querySelector('canvas');
            const r = canvas.getBoundingClientRect();
            const sx = r.width / (Graphics.width || canvas.width), sy = r.height / (Graphics.height || canvas.height);
            const t = win.worldTransform;
            const x = t ? t.tx : win.x, y = t ? t.ty : win.y;
            return { left: r.left + x * sx, top: r.top + y * sy, width: win.width * sx, height: win.height * sy };
        } catch (e) { return null; }
    };
    // Окно на экране: открыто до конца, видно оно и его родитель (плагины прячут окно имени через visible)
    const winShown = (w) => !!w && w.visible !== false && (w.openness === undefined || w.openness >= 255) && w.width > 0 && w.height > 0
        && !(w.parent && w.parent.visible === false);
    // Текст без кодов сообщений — как plainText в setupSceneMarks
    const msgText = (s) => String(s || '').replace(/⁠/g, '').replace(/(?:\x1b|\\)[A-Za-z]+\d*\[[^\]]*\]|(?:\x1b|\\)[A-Za-z]+\d*<[^>]*>|\x1b|\\[A-Za-z{}|.!<>^$#_-]/g, '').replace(/\s+/g, ' ').trim();
    const mkEl = (tag, cls, text) => {
        const el = document.createElement(tag);
        if (cls) el.className = cls;
        if (text !== undefined) el.textContent = text;
        return el;
    };
    // Где игра сейчас: имя карты на экране, без него — в редакторе; «MAP043» человеку ничего не говорит
    const placeNow = () => {
        try {
            const shown = msgText($gameMap.displayName && $gameMap.displayName());
            const info = typeof $dataMapInfos !== 'undefined' && $dataMapInfos[$gameMap.mapId()];
            const name = shown || msgText(info && info.name);
            return /^map\s*\d+$/i.test(name) ? '' : name.slice(0, 60);
        } catch (e) { return ''; }
    };
    const agoText = (at) => {
        const min = Math.max(0, Math.round((Date.now() - at) / 60e3));
        return min < 1 ? T.ago_now : min < 60 ? T.ago_min(min) : min < 48 * 60 ? T.ago_h(Math.round(min / 60)) : T.code_days(Math.round(min / 1440));
    };
    const hintsUrl = (rest) => `${window.__RPG.hints}/${encodeURIComponent(GAME_ID)}${rest}`;
    const hintsGet = (rest) => fetch(hintsUrl(rest), { credentials: 'same-origin', cache: 'no-store' })
        .then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); });
    // Клавиши — нашим окнам, пока они открыты: Escape закрывает их, а не уходит игре
    const UI_KEEP = ['keydown', 'keyup', 'keypress', 'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'touchmove', 'wheel', 'contextmenu'];
    const keepInside = (el) => UI_KEEP.forEach((t) => el.addEventListener(t, (e) => e.stopPropagation(), { passive: true }));
    // Стили обоих окон — один раз
    let codeWhoisStyled = false;
    function styleCodeWhois() {
        if (codeWhoisStyled) return;
        codeWhoisStyled = true;
        const style = document.createElement('style');
        style.textContent = `
            #_codehelp { position: fixed; z-index: 2147483645; color: var(--mk-text); font: 400 14px/1.45 var(--mk-font); letter-spacing: 0; }
            #_codehelp *, #_whois * { box-sizing: border-box; }
            /* ._ch_dim ниже — display: block, сильнее атрибута hidden: «цифр не нашлось» стояло под найденной строкой */
            #_codehelp [hidden] { display: none !important; }
            /* «?» — кружок с пиксельным знаком, как ⚙: тёмный, тонкая золотая рамка */
            #_codehelp ._ch_q { position: fixed; width: 36px; height: 36px; padding: 0; display: flex; align-items: center; justify-content: center;
                border: 1px solid var(--mk-gold-line-strong); border-radius: 50%; background: var(--mk-plate); color: var(--mk-gold-light);
                font: 600 20px/1 var(--mk-font); cursor: pointer; }
            @media (pointer: coarse) { #_codehelp ._ch_q { width: 44px; height: 44px; } }
            #_codehelp ._ch_q[aria-expanded="true"] { background: var(--mk-bg-card); border-color: var(--mk-gold); box-shadow: inset 0 0 0 1px var(--mk-gold); }
            @media (hover: hover) { #_codehelp ._ch_q:hover { border-color: var(--mk-gold); } }
            #_codehelp ._ch_q:focus-visible, #_codehelp button:focus-visible, #_whois button:focus-visible { outline: 2px solid var(--mk-gold); outline-offset: 2px; }
            #_codehelp ._ch_box { position: fixed; width: min(340px, calc(100vw - 24px)); max-height: min(60vh, 420px); overflow: auto; padding: 12px 14px;
                border: 1px solid var(--mk-line-window); border-radius: var(--mk-radius-lg); background: var(--mk-bg-card); -webkit-user-select: text; user-select: text; }
            /* Телефон лёжа: шире — тогда ниже и помещается над окном числа */
            @media (orientation: landscape) and (max-height: 500px) { #_codehelp ._ch_box { width: min(440px, calc(100vw - 24px)); } }
            #_codehelp ._ch_title { margin: 0 0 8px; color: var(--mk-text); font-weight: 600; }
            #_codehelp ._ch_line { margin: 0 0 8px; padding: 2px 0 2px 10px; border-left: 2px solid var(--mk-gold-line-strong); overflow-wrap: anywhere; }
            #_codehelp ._ch_line b { color: var(--mk-gold-light); font-weight: 600; }
            #_codehelp ._ch_line small, #_codehelp ._ch_dim { display: block; color: var(--mk-text-dim); font-size: 12px; }
            #_codehelp ._ch_dim { margin: 0 0 10px; font-size: 13px; }
            #_codehelp ._ch_row { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
            #_codehelp ._ch_btn, #_whois ._w_btn { min-height: 36px; padding: 6px 12px; border: 1px solid var(--mk-line-chip); border-radius: var(--mk-radius-sm);
                background: transparent; color: var(--mk-text); font: 500 13px/1.2 var(--mk-font); cursor: pointer; }
            #_codehelp ._ch_btn._ch_quiet { color: var(--mk-text-dim); }
            @media (pointer: coarse) { #_codehelp ._ch_btn { min-height: 44px; } }
            @media (hover: hover) { #_codehelp ._ch_btn:hover, #_whois ._w_btn:hover { border-color: var(--mk-gold); color: var(--mk-gold-light); } }
            #_codehelp ._ch_btn:active, #_whois ._w_btn:active { border-color: var(--mk-gold); color: var(--mk-gold-light); }
            #_codehelp ._ch_warn { margin: 10px 0 0; padding-top: 10px; border-top: 1px solid var(--mk-hair); }
            /* Само число — крупно пиксельным шрифтом, моноширинно: так его удобно переносить цифра за цифрой */
            #_codehelp ._ch_answer { margin: 10px 0 0; padding-top: 10px; border-top: 1px solid var(--mk-hair); }
            #_codehelp ._ch_num { display: block; margin-top: 4px; color: var(--mk-gold-light); font: 600 28px/1.1 var(--mk-font); letter-spacing: 0.12em; font-variant-numeric: tabular-nums; }
            /* Карточка и список — в месте П (._rpg_place, setupPanelPlace): полоса справа или шторка снизу */
            #_whois { z-index: 2147483610; -webkit-user-select: text; user-select: text; }
            #_whois svg { fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
            /* Ручка шторки: цель 120×44 по центру (× справа в строке имени не задевает), сама черта — 44×4 */
            #_whois ._w_handle { display: none; flex: none; width: 120px; height: 44px; margin: 0 auto -18px; padding: 0; align-items: flex-start; justify-content: center; border: 0;
                background: transparent; touch-action: none; cursor: grab; position: relative; z-index: 1; }
            #_whois ._w_handle::before { margin-top: 10px; }
            #_whois ._w_handle::before { content: ''; width: 44px; height: 4px; border-radius: 2px; background: var(--mk-gold-line-strong); }
            #_whois ._w_head { flex: none; display: flex; align-items: center; gap: 10px; min-height: 64px; padding: 10px 12px 10px 20px; border-bottom: 1px solid var(--mk-hair); }
            #_whois ._w_title { flex: 1; min-width: 0; color: var(--mk-gold-light); font: 600 22px/1.1 var(--mk-font); }
            /* «‹ Подсказки» — шаг назад: слева в шапке, без рамки */
            #_whois ._w_back { flex: 1; min-width: 0; display: inline-flex; align-items: center; gap: 6px; min-height: 44px; padding: 0; border: 0; background: transparent;
                color: var(--mk-gold-light); font: 600 15px/1.2 var(--mk-font); text-align: left; cursor: pointer; }
            #_whois ._w_back svg, #_whois ._w_chev svg { width: 18px; height: 18px; flex: none; }
            #_whois ._w_back span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
            @media (hover: hover) { #_whois ._w_back:hover { color: var(--mk-text); } }
            #_whois ._w_body { flex: 1 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain; -webkit-overflow-scrolling: touch; padding: 18px 20px 20px; }
            #_whois ._w_card { display: flex; gap: 14px; align-items: flex-start; }
            #_whois ._w_who { flex: 1; min-width: 0; }
            #_whois ._w_cardx { display: none; }
            /* Лицо в карточке не нажимается — без рамки; лица-кнопки («Кто здесь») — в тонкой рамке */
            #_whois ._w_face, #_hints ._w_face { position: relative; flex-shrink: 0; width: 72px; height: 72px; border-radius: var(--mk-radius-sm); background: var(--mk-bg-deep) no-repeat;
                overflow: hidden; display: flex; align-items: center; justify-content: center; color: var(--mk-text-dim); }
            #_whois ._w_face img, #_hints ._w_face img { width: 100%; height: 100%; object-fit: cover; object-position: top; }
            #_whois ._w_face._px img, #_hints ._w_face._px img { image-rendering: pixelated; object-fit: contain; }
            #_whois ._w_face._px svg, #_hints ._w_face._px svg { width: 100%; height: 100%; stroke: none; }
            #_whois ._w_face svg, #_hints ._w_face svg { width: 60%; height: 60%; fill: currentColor; stroke: none; }
            #_whois ._w_sm { width: 42px; height: 42px; border: 1px solid var(--mk-gold-line); }
            #_whois ._w_name { margin: 0; color: var(--mk-text); font: 600 18px/1.25 var(--mk-font); overflow-wrap: anywhere; }
            #_whois ._w_role { display: block; color: var(--mk-text-dim); font-size: 14px; }
            #_whois ._w_count { margin: 4px 0 0; font-size: 13px; color: var(--mk-text-dim); }
            #_whois ._w_count b { color: var(--mk-gold); font-weight: 600; }
            /* «С начала» и «Из игры» — строками, как в описании героя («120lbs» / «Likes»), а не «120lbsLikes». На телефоне — строка-две и «⌄» */
            #_whois ._w_fact { position: relative; margin: 14px 0 0; }
            #_whois ._w_from { display: block; margin-bottom: 2px; color: var(--mk-text-dim); font-size: 12px; }
            #_whois ._w_ftext { margin: 0; white-space: pre-line; overflow-wrap: anywhere; }
            #_whois ._w_more { display: none; position: absolute; right: -10px; bottom: -10px; width: 44px; height: 44px; padding: 0; align-items: center; justify-content: center;
                border: 0; background: transparent; color: var(--mk-gold); cursor: pointer; }
            #_whois ._w_more svg { width: 18px; height: 18px; transform: rotate(180deg); }
            #_whois ._w_fact._open ._w_more svg { transform: none; }
            #_whois ._w_h { margin: 18px 0 6px; color: var(--mk-text); font: 600 13px/1.3 var(--mk-font); }
            /* «Её числа»: строка — к чит-меню шагом (› в конце); поля листа игры — текстом, не нажимаются */
            #_whois ._w_num { display: flex; align-items: center; gap: 10px; width: 100%; min-height: 44px; padding: 8px 2px; border: 0; border-top: 1px solid var(--mk-gold-wash);
                background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
            #_whois ._w_num:last-child { border-bottom: 1px solid var(--mk-gold-wash); }
            @media (hover: hover) { #_whois button._w_num:hover { background: var(--mk-gold-wash); } }
            #_whois ._w_lab { flex: 1; min-width: 0; overflow-wrap: anywhere; }
            #_whois ._w_val { color: var(--mk-gold); font-weight: 600; font-variant-numeric: tabular-nums; }
            #_whois ._w_diff { min-width: 22px; color: var(--mk-text-dim); font-size: 12px; font-variant-numeric: tabular-nums; }
            #_whois ._w_chev { display: inline-flex; color: var(--mk-gold); }
            #_whois ._w_nrow { display: flex; align-items: center; gap: 12px; }
            #_whois ._w_ntext { flex: 1; min-width: 0; margin: 0; }
            #_whois ._w_path { flex: none; min-height: 44px; padding: 0 14px; }
            /* «Её сцены» — главная кнопка карточки: во всю ширину, залита золотом, как «Играть отсюда» */
            #_whois ._w_main { display: flex; align-items: center; justify-content: center; gap: 10px; width: 100%; min-height: 44px; margin-top: 18px; padding: 0 14px;
                border: 1px solid var(--mk-gold); border-radius: var(--mk-radius-sm); background: var(--mk-gold); color: var(--mk-bg-deep); font: 600 15px/1.2 var(--mk-font); cursor: pointer; }
            #_whois ._w_main svg { width: 20px; height: 20px; }
            @media (hover: hover) { #_whois ._w_main:hover { background: var(--mk-gold-light); border-color: var(--mk-gold-light); } }
            #_whois ._w_main:active { background: var(--mk-gold-light); border-color: var(--mk-gold-light); }
            #_whois ._w_none { margin: 16px 0 0; color: var(--mk-text-dim); }
            /* Список «Все люди»: заголовок с числом первой строкой, группы, строка человека — вся кнопка */
            #_whois ._w_ltitle { margin: 0 0 6px; color: var(--mk-text); font: 600 20px/1.25 var(--mk-font); }
            #_whois ._w_n { margin-left: 8px; color: var(--mk-gold); font-weight: 500; }
            #_whois ._w_grp { margin: 14px 0 2px; color: var(--mk-text); font: 600 15px/1.3 var(--mk-font); }
            #_whois ._w_row { width: 100%; min-height: 56px; display: flex; align-items: center; gap: 12px; padding: 6px 4px; border: 0; border-bottom: 1px solid var(--mk-gold-wash);
                background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
            @media (hover: hover) { #_whois ._w_row:hover { background: var(--mk-gold-wash); } }
            #_whois ._w_rt { flex: 1; min-width: 0; display: flex; flex-direction: column; }
            #_whois ._w_rt ._w_name { font-size: 15px; }
            #_whois ._w_rn { flex: none; color: var(--mk-text-dim); font-size: 13px; white-space: nowrap; }
            #_whois ._w_down svg { transform: rotate(180deg); }
            #_whois ._w_roles[aria-expanded="true"] ._w_down svg { transform: none; }
            #_whois ._w_sub { margin: 14px 0 6px; color: var(--mk-text-dim); font-size: 13px; }
            /* «Кто здесь» в «Подсказках»: лица 60 px в ряд, имя до двух строк; у того, кто говорит, — золотая рамка */
            #_hints ._w_here { display: flex; gap: 10px; margin: 4px 0 2px; }
            #_hints ._w_hf { width: 64px; display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 0; border: 0; background: transparent; color: var(--mk-text);
                font: 400 12px/1.2 var(--mk-font); cursor: pointer; }
            #_hints ._w_hfw { position: relative; display: block; }
            #_hints ._w_hf ._w_face { width: 60px; height: 60px; border: 1px solid var(--mk-gold-line); }
            #_hints ._w_hf._speak ._w_face { border: 2px solid var(--mk-gold); }
            @media (hover: hover) { #_hints ._w_hf:hover ._w_face { border-color: var(--mk-gold); } }
            #_hints ._w_hf:focus-visible { outline: 2px solid var(--mk-gold); outline-offset: 2px; }
            #_hints ._w_dot { position: absolute; top: -4px; right: -4px; width: 11px; height: 11px; border-radius: 50%; background: var(--mk-gold); box-shadow: 0 0 0 2px var(--mk-bg-card); }
            #_hints ._w_hn { max-width: 64px; text-align: center; overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; }
            #_hints ._w_hs { color: var(--mk-text-dim); font-size: 12px; }
            #_hints ._w_hs._new { color: var(--mk-gold); }
            /* Телефон лёжа: лицо 56, «С начала» — две строки и «⌄» */
            @media (max-height: 500px) and (orientation: landscape) {
                #_whois ._w_head { min-height: 52px; padding: 4px 12px 4px 16px; }
                #_whois ._w_body { padding: 10px 16px 14px; }
                #_whois ._w_card > ._w_face { width: 56px; height: 56px; }
                #_whois ._w_fact { margin-top: 8px; }
                #_whois ._w_from { display: none; }
                #_whois ._w_fact:not(._open) ._w_ftext { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; padding-right: 30px; }
                #_whois ._w_fact._cut ._w_more, #_whois ._w_fact._open ._w_more { display: flex; }
                #_whois ._w_h { margin-top: 10px; }
                #_whois ._w_main { margin-top: 12px; }
            }
            /* Телефон стоя — шторка: ручка, × в строке имени (шапки у первого шага нет), лицо 52, «С начала» — строкой и «⌄» */
            @media (orientation: portrait) {
                #_whois ._w_handle { display: flex; }
                /* Список — шаг «Подсказок»: на полэкрана, как они, с прокруткой внутри; карточка — по содержимому, не выше 70 %, а на невысоком
                   экране — столько, чтобы картинка 4:3 осталась во всю ширину (60 — ряд ⚙): под ней реплика, из-за которой карточку открыли */
                #_whois._list { height: 50dvh; }
                #_whois:not(._list) { max-height: max(50dvh, min(70dvh, calc(100dvh - 60px - 75vw))); }
                #_whois._first ._w_head { display: none; }
                #_whois._first ._w_cardx { display: flex; flex: none; margin-right: -4px; }
                #_whois ._w_body { padding: 8px 16px 16px; }
                #_whois ._w_card > ._w_face { width: 52px; height: 52px; }
                #_whois ._w_from { display: none; }
                #_whois ._w_fact:not(._open) ._w_ftext { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 1; line-clamp: 1; overflow: hidden; padding-right: 30px; }
                #_whois ._w_fact._cut ._w_more, #_whois ._w_fact._open ._w_more { display: flex; }
            }
        `;
        document.head.appendChild(style);
    }

    // --- Кодовые замки ---
    // Игра просит число (команда 103 «Ввод числа»), а ближайшее условие сравнивает его с числом в три цифры и больше — это замок с
    // кодом (сейф, дверь, телефон). У окна числа — золотой «?». Первое нажатие: где в уже показанном тексте были эти цифры — реплики и
    // описания, что игра выводила на этом устройстве (журнал цифр, LOG_KEY), и реплики увиденных сцен «Пути» (сервер, /hints/…/code).
    // Не нашлось — так и пишем. Потом, после предупреждения, — само число, с которым игра сравнит ввод. Вводит его всегда человек: мы
    // ничего не нажимаем. Всё — чтением списка команд рядом с 103, бесплатно
    const LOCK_LOOK = 12;
    const LOCK_SCRIPT = (v) => new RegExp(`\\$gameVariables\\.value\\(\\s*${v}\\s*\\)\\s*(?:===?|!==?)\\s*(\\d{3,9})(?!\\d)|(?<![\\d.])(\\d{3,9})\\s*(?:===?|!==?)\\s*\\$gameVariables\\.value\\(\\s*${v}\\s*\\)`);
    // Условие (111) о переменной ввода: «равно» или «не равно» числу, другой переменной или в скрипте. ces — $dataCommonEvents: общее
    // событие сразу после ввода (117) смотрим тоже, на один уровень. → { varId, digits, want } | { varId, digits, ref } (число лежит в
    // переменной ref — берём его в миг нажатия: так и у замков со случайным кодом) | null
    function lockCode(list, index, ces) {
        const c = Array.isArray(list) && list[index];
        if (!c || c.code !== 103 || !Array.isArray(c.parameters)) return null;
        const varId = Number(c.parameters[0]);
        const digits = Number(c.parameters[1]) || 0;
        if (!(varId > 0) || digits < 3) return null;
        const max = Math.pow(10, Math.min(digits, 9));
        const fits = (n) => Number.isInteger(n) && n >= 100 && n < max;
        const test = (x) => {
            const p = x && x.code === 111 && x.parameters;
            if (!p) return null;
            if (p[0] === 1 && Number(p[1]) === varId && (p[4] === 0 || p[4] === 5)) {
                if (p[2] === 0) return fits(Number(p[3])) ? { varId, digits, want: Number(p[3]) } : null;
                if (p[2] === 1 && Number(p[3]) > 0 && Number(p[3]) !== varId) return { varId, digits, ref: Number(p[3]) };
            }
            if (p[0] === 12 && typeof p[1] === 'string') {
                const m = LOCK_SCRIPT(varId).exec(p[1]);
                const n = m ? Number(m[1] || m[2]) : NaN;
                if (fits(n)) return { varId, digits, want: n };
            }
            return null;
        };
        const scan = (cmds, from, depth) => {
            for (let i = from; i < cmds.length && i < from + LOCK_LOOK; i++) {
                const x = cmds[i];
                if (!x) continue;
                if (x.code === 103) return null;   // следующий ввод числа — уже не этот замок
                const hit = test(x);
                if (hit) return hit;
                if (x.code === 117 && depth === 0 && ces && x.parameters) {
                    const ce = ces[x.parameters[0]];
                    const got = ce && Array.isArray(ce.list) ? scan(ce.list, 0, 1) : null;
                    if (got) return got;
                }
            }
            return null;
        };
        return scan(list, index + 1, 0);
    }
    // Числа из трёх цифр и больше в тексте: «4821», «4-8-2-1», «４８２１», и каждая группа длинного («090-1234-5678») → ['4821']
    function digitsIn(text) {
        const s = String(text || '').replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0));
        const out = [];
        const add = (n) => { if (n.length >= 3 && n.length <= 9 && !out.includes(n)) out.push(n); };
        for (const m of s.matchAll(/\d(?:[ \-・.]?\d)+/g)) {
            add(m[0].replace(/\D/g, ''));
            m[0].split(/[ \-・.]/).forEach(add);
        }
        return out;
    }
    // Как число выглядит в окне ввода (нули впереди до числа цифр) и как его пишут в тексте
    const codeForms = (digits, value) => [...new Set([String(value).padStart(digits, '0'), String(value)])];
    // Записи журнала цифр с этим числом — новые первыми
    const codeHits = (log, forms) => (Array.isArray(log) ? log : []).filter((x) => x && Array.isArray(x.n) && x.n.some((n) => forms.includes(n))).reverse();

    function setupCodeHelp() {
        if (!GAME_ID) return;
        const LOG_KEY = `rpgfix_digits_${WHO ? `${WHO}/` : ''}${GAME_ID}`;
        const LOG_MAX = 150;
        let log = null;
        const readLog = () => {
            if (!log) { try { log = JSON.parse(localStorage.getItem(LOG_KEY) || '[]'); } catch (e) { log = []; } }
            if (!Array.isArray(log)) log = [];
            return log;
        };
        let saveTimer = 0;
        // Показанный текст с цифрами — в журнал этой игры (своё у каждого, кто играет в этом браузере). Тот же текст второй раз —
        // только свежее время
        const noteDigits = (raw) => {
            const text = msgText(raw);
            if (!text || text.length > 800 || !/[0-9０-９]{1}/.test(text)) return;
            const n = digitsIn(text);
            if (!n.length) return;
            const list = readLog();
            const was = list.findIndex((x) => x && x.t === text.slice(0, 300));
            if (was >= 0) list.splice(was, 1);
            list.push({ n, t: text.slice(0, 300), m: placeNow(), at: Date.now() });
            while (list.length > LOG_MAX) list.shift();
            clearTimeout(saveTimer);
            saveTimer = setTimeout(() => { try { localStorage.setItem(LOG_KEY, JSON.stringify(list)); } catch (e) { /* без хранилища — до перезагрузки */ } }, 400);
        };
        let lock = null;   // { varId, digits, want | ref } — замок того ввода числа, что сейчас на экране
        const wrap = (owner, name, make) => {
            const orig = owner && owner[name];
            if (typeof orig !== 'function' || orig.__rpgCode) return;
            owner[name] = make(orig);
            owner[name].__rpgCode = true;
        };
        // Ставим и после плагинов: они подменяют эти методы своими. Повторная запись той же реплики — та же строка журнала
        const install = () => {
            if (typeof Window_Message !== 'undefined') wrap(Window_Message.prototype, 'startMessage', (orig) => function () {
                const r = orig.apply(this, arguments);
                try { noteDigits($gameMessage.allText ? $gameMessage.allText() : ($gameMessage._texts || []).join(' ')); } catch (e) { /* без реплики */ }
                return r;
            });
            if (typeof Window_ScrollText !== 'undefined') wrap(Window_ScrollText.prototype, 'startMessage', (orig) => function () {
                try { noteDigits($gameMessage.allText()); } catch (e) { /* без текста */ }
                return orig.apply(this, arguments);
            });
            // Описания предметов («Записка: код 0712») — в окне помощи
            if (typeof Window_Help !== 'undefined') wrap(Window_Help.prototype, 'setText', (orig) => function (text) {
                if (text !== this._text) try { noteDigits(text); } catch (e) { /* без текста */ }
                return orig.apply(this, arguments);
            });
            // Ввод числа: и командой 103, и сразу за репликой (101 сама зовёт setupNumInput) — текущая команда интерпретатора та самая
            if (typeof Game_Interpreter !== 'undefined') wrap(Game_Interpreter.prototype, 'setupNumInput', (orig) => function () {
                try { lock = lockCode(this._list, this._index, window.$dataCommonEvents); } catch (e) { lock = null; }
                return orig.apply(this, arguments);
            });
        };
        install();
        setInterval(install, 1000);

        let root = null, q = null, box = null;
        const numberWindow = () => {
            const sc = typeof SceneManager !== 'undefined' && SceneManager._scene;
            if (!sc) return null;
            const w = sc._numberInputWindow || (sc._messageWindow && sc._messageWindow._numberWindow);
            if (w && winShown(w) && w.active !== false) return w;
            return null;
        };
        const wantNow = () => {
            if (!lock) return null;
            if (lock.want !== undefined) return lock.want;
            try { const v = $gameVariables.value(lock.ref); return Number.isInteger(v) && v >= 100 && v < Math.pow(10, Math.min(lock.digits, 9)) ? v : null; } catch (e) { return null; }
        };
        const closeBox = () => { if (box) { box.remove(); box = null; } if (q) q.setAttribute('aria-expanded', 'false'); };
        const hide = () => { closeBox(); if (root) { root.remove(); root = null; q = null; } };
        const place = (win) => {
            const r = pageRectOf(win);
            if (!r || !q) return;
            const size = q.offsetWidth || 36;
            let left = r.left + r.width + 8;
            if (left + size > innerWidth - 8) left = r.left - size - 8;
            q.style.left = `${Math.max(8, left)}px`;
            q.style.top = `${Math.max(8, Math.min(innerHeight - size - 8, r.top))}px`;
            // Зовут четыре раза в секунду: ничего не сменилось — не трогаем, иначе прокрутка окошка прыгала бы к началу
            const key = () => [r.left, r.top, r.width, r.height, innerWidth, innerHeight, box.scrollHeight].join();
            if (box && box._at !== key()) {
                box.style.width = box.style.maxHeight = '';
                const bw = box.offsetWidth || 340, bh = box.offsetHeight || 200;
                const qr = q.getBoundingClientRect();
                let bl = qr.right - bw;
                if (bl < 12) bl = 12;
                if (bl + bw > innerWidth - 12) bl = innerWidth - 12 - bw;
                // Отступаем от окна числа, а не от «?»: код переписывают из окошка в число, видно должно быть и то и другое. Под ним; не
                // влезло — над ним (чуть ниже ростом, остальное прокруткой); тесно и там — сбоку; негде совсем — как получится у «?»
                const low = Math.max(qr.bottom, r.top + r.height) + 8, room = Math.min(qr.top, r.top) - 8 - 12;
                let bt = low;
                if (low + bh > innerHeight - 12) {
                    const right = Math.max(qr.right, r.left + r.width) + 8, left = Math.min(qr.left, r.left) - 8;
                    const onRight = innerWidth - 12 - right >= left - 12;
                    const w = Math.floor(Math.min(bw, onRight ? innerWidth - 12 - right : left - 12));
                    if (bh <= room || room >= 180) {
                        if (bh > room) box.style.maxHeight = `${Math.floor(room)}px`;
                        bt = 12 + room - Math.min(bh, Math.floor(room));
                    } else if (w >= 220) {
                        box.style.width = `${w}px`;
                        bl = onRight ? right : left - w;
                        bt = Math.max(12, Math.min(r.top, innerHeight - 12 - box.offsetHeight));
                    } else bt = qr.bottom + 8 + bh > innerHeight - 12 ? Math.max(12, qr.top - 8 - bh) : qr.bottom + 8;
                }
                box.style.left = `${bl}px`;
                box.style.top = `${bt}px`;
                box._at = key();
            }
        };
        // Строка с цифрами подсвечена: человек сразу видит, где они
        const lineEl = (text, forms, small) => {
            const p = mkEl('p', '_ch_line');
            const re = new RegExp(`(${forms.map((f) => f.split('').join('[ \\-・.]?')).join('|')})`);
            const parts = String(text).split(re);
            parts.forEach((part, i) => { if (part) p.append(i % 2 ? mkEl('b', '', part) : document.createTextNode(part)); });
            if (small) p.append(mkEl('small', '', small));
            return p;
        };
        function openBox() {
            const want = wantNow();
            if (want === null) return;
            const forms = codeForms(lock.digits, want);
            box = mkEl('div', '_ch_box');
            box.setAttribute('role', 'dialog');
            box.setAttribute('aria-label', T.code_seen);
            box.append(mkEl('p', '_ch_title', T.code_seen));
            const lines = mkEl('div');
            const shown = new Set();
            for (const x of codeHits(readLog(), forms).slice(0, 3)) {
                shown.add(x.t);
                lines.append(lineEl(x.t, forms, [x.m, agoText(x.at)].filter(Boolean).join(', ')));
            }
            const none = mkEl('p', '_ch_dim', T.code_looking);
            none.hidden = shown.size > 0;
            box.append(lines, none);
            const done = () => { none.textContent = T.code_none; none.hidden = shown.size > 0; };
            // Увиденные сцены «Пути» — и с других устройств, и до того, как появился журнал цифр
            if (window.__RPG && window.__RPG.hints) {
                hintsGet(`/code?n=${encodeURIComponent(forms.join(','))}`).then((d) => {
                    for (const x of (d && Array.isArray(d.seen) ? d.seen : [])) {
                        if (!x || !x.line || shown.has(x.line)) continue;
                        shown.add(x.line);
                        lines.append(lineEl(x.line, forms, [x.label && `«${x.label}»`, x.map, x.at && agoText(x.at)].filter(Boolean).join(', ')));
                    }
                }).catch(() => {}).then(done);
            } else done();
            // Ответ — только после ясного предупреждения, и только показать: в окно числа его вводит сам человек
            const row = mkEl('div', '_ch_row');
            const reveal = mkEl('button', '_ch_btn _ch_quiet', T.code_reveal);
            reveal.type = 'button';
            reveal.addEventListener('click', () => {
                row.remove();
                const warn = mkEl('div', '_ch_warn');
                warn.append(mkEl('p', '', T.code_warn));
                const r2 = mkEl('div', '_ch_row');
                const yes = mkEl('button', '_ch_btn', T.code_yes);
                yes.type = 'button';
                const no = mkEl('button', '_ch_btn _ch_quiet', T.code_no);
                no.type = 'button';
                yes.addEventListener('click', () => {
                    const now = wantNow();
                    warn.replaceWith((() => {
                        const a = mkEl('div', '_ch_answer');
                        a.append(mkEl('span', '_ch_dim', T.code_answer), mkEl('span', '_ch_num', now === null ? '—' : String(now).padStart(lock.digits, '0')));
                        return a;
                    })());
                    const win = numberWindow();
                    if (win) place(win);
                });
                no.addEventListener('click', closeBox);
                r2.append(yes, no);
                warn.append(r2);
                box.append(warn);
                yes.focus();
                const win = numberWindow();
                if (win) place(win);
            });
            row.append(reveal);
            box.append(row);
            root.append(box);
            q.setAttribute('aria-expanded', 'true');
            const win = numberWindow();
            if (win) place(win);
        }
        const show = (win) => {
            if (!root) {
                styleCodeWhois();
                root = mkEl('div');
                root.id = '_codehelp';
                q = mkEl('button', '_ch_q', '?');
                q.type = 'button';
                q.setAttribute('aria-label', T.code_help);
                q.setAttribute('aria-expanded', 'false');
                q.addEventListener('click', () => (box ? closeBox() : openBox()));
                root.append(q);
                keepInside(root);
                document.body.appendChild(root);
            }
            place(win);
        };
        // Окно числа на экране и у него замок — «?» рядом; закрылось (ввели, ушли со сцены) — убираем и сам замок
        setInterval(() => {
            const win = lock && !(window.__rpgPanic && window.__rpgPanic.isOn()) ? numberWindow() : null;
            if (win && wantNow() !== null) show(win);
            else {
                if (root) hide();
                if (lock && !numberWindow()) {
                    try { if (!$gameMessage.numInputVariableId || !$gameMessage.numInputVariableId()) lock = null; } catch (e) { lock = null; }
                }
            }
        }, 250);
        window.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape' || !box) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            closeBox();
            q?.focus();
        }, true);
        uppers.push(() => { if (!box) return false; closeBox(); return true; });
        // Касание мимо окна закрывает его; самому касанию — куда шло
        window.addEventListener('pointerdown', (e) => { if (box && !(e.target && e.target.closest && e.target.closest('#_codehelp'))) closeBox(); }, true);
    }

    // --- Пиксельный бюст вместо силуэта ---
    // У встреченного без лица и картинки — голова и плечи 16×16, как во вкладке окна игры. Это копия frontend/src/avatarGrid.js
    // (avatarOf): страница игры чужая и модулей библиотеки не видит. Правят там — правят и тут; совпадение копий проверяют оба теста
    // одним набором ожидаемых полос (api/ingame.test.js и frontend/tests/unit/avatarGrid.test.js)
    const avatarOf = (() => {
        const hex = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
        const BG = hex('#0f0d15'); // палитра-ок: пиксельный аватар — картинка, а не интерфейс (так же в avatarGrid.js)
        const GOLD_LIGHT = hex('#f0d080');
        const GOLD_DIM = hex('#7a6030');
        const GOLD_MUTED = hex('#aa8844');
        const SKIN = hex('#c9a27a');
        const TONES = ['#8e2b2b', '#9a4a22', '#b07a2a', '#6f7a2e', '#3f6b3a', '#2f6b66', '#3e5a7a', '#4a4a8a', '#5e3d6e', '#5a5f66', '#b9ad8f'].map(hex); // палитра-ок: тона аватаров — картинка
        const mix = (a, b, t) => a.map((v, i) => Math.round(v * (1 - t) + b[i] * t));
        const css = (c) => `rgb(${c[0]},${c[1]},${c[2]})`;
        const hashOf = (s) => {
            let h = 2166136261;
            for (const ch of String(s)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619) >>> 0; }
            return h;
        };
        const HAIR = {
            short: ['................', '................', '................', '.....######.....', '....########....', '...##########...', '...###....###...', '...##......##...', '...#........#...'],
            spiky: ['................', '................', '.....#.##.#.....', '....########....', '...##########...', '...##########...', '...###....###...', '...##......##...', '...#........#...'],
            fringe: ['................', '................', '................', '.....######.....', '....########....', '...##########...', '...##########...', '...##.#..#.##...', '...#........#...'],
            long: ['................', '................', '................', '.....######.....', '....########....', '...##########...', '...###....###...', '...##......##...', '...##......##...', '...##......##...', '...##......##...', '...###....###...', '....##....##....'],
            twin: ['................', '................', '................', '.....######.....', '....########....', '..############..', '.####......####.', '.###........###.', '.##..........##.', '.##..........##.', '.##..........##.', '..#..........#..'],
            bob: ['................', '................', '................', '.....######.....', '....########....', '...##########...', '...##########...', '...##......##...', '...##......##...', '...##......##...', '...###....###...'],
            helmet: ['................', '................', '.......##.......', '.....######.....', '....########....', '...##########...', '...##########...', '...##..##..##...', '...#...##...#...', '...#........#...'],
            hood: ['................', '................', '......####......', '....########....', '...##########...', '..###......###..', '..##........##..', '..##........##..', '..##........##..', '..##........##..', '..###......###..', '...##......##...'],
            horns: ['................', '..#..........#..', '..##........##..', '...##########...', '....########....', '...##########...', '...###....###...', '...##......##...', '...#........#...'],
        };
        const FACE = ['................', '................', '................', '................', '................', '................', '......####......', '.....######.....', '....########....', '....########....', '....##.##.##....', '.....######.....', '......####......', '.......##.......'];
        const BODY = ['................', '................', '................', '................', '................', '................', '................', '................', '................', '................', '................', '................', '.......##.......', '...##########...', '..############..', '.##############.'];
        const ROLES = [
            ['guard', /guard|soldier|knight|sentry|衛兵|门番|門番|兵士|士兵|卫兵|守卫|騎士|骑士|стражн|охранник|солдат|рыцар/i],
            ['robe', /priest|cult|nun|monk|sister|神父|修道女|シスター|信者|教徒|司祭|修女|священ|культист|монах/i],
            ['demon', /demon|imp\b|devil|悪魔|魔族|魔物|恶魔|魔人|демон|черт/i],
        ];
        const roleOf = (src) => (ROLES.find(([, re]) => re.test(String(src || ''))) || [''])[0];
        return (src, gender) => {
            const h = hashOf(src);
            const role = roleOf(src);
            const col = TONES[(h >>> 8) % TONES.length];
            const style = role === 'guard' ? 'helmet' : role === 'robe' ? 'hood' : role === 'demon' ? 'horns'
                : gender === 'f' ? ['long', 'twin', 'bob'][(h >>> 16) % 3] : ['short', 'spiky', 'fringe'][(h >>> 16) % 3];
            const hairCol = role === 'guard' ? mix(hex('#8a8f98'), GOLD_MUTED, 0.15) : col;
            const cloth = role === 'guard' ? mix(GOLD_DIM, BG, 0.2) : mix(col, BG, 0.45);
            const cells = Array.from({ length: 16 }, () => Array(16).fill(null));
            BODY.forEach((r, y) => [...r].forEach((c, x) => { if (c === '#') cells[y][x] = y === 12 ? mix(SKIN, BG, 0.25) : cloth; }));
            for (let x = 4; x < 12; x++) if (cells[13][x]) cells[13][x] = GOLD_MUTED;
            FACE.forEach((r, y) => [...r].forEach((c, x) => { if (c === '#') cells[y][x] = SKIN; }));
            cells[10][6] = BG;
            cells[10][9] = BG;
            HAIR[style].forEach((r, y) => [...r].forEach((c, x) => {
                if (c !== '#') return;
                cells[y][x] = role === 'robe' ? mix(col, BG, 0.2) : style === 'helmet' && y === 6 ? GOLD_MUTED : y <= 4 ? mix(hairCol, GOLD_LIGHT, 0.2) : hairCol;
            }));
            const rects = [];
            cells.forEach((row, y) => {
                for (let x = 0; x < 16;) {
                    const c = row[x];
                    if (!c) { x++; continue; }
                    let w = 1;
                    while (x + w < 16 && row[x + w] && css(row[x + w]) === css(c)) w++;
                    rects.push([x, y, w, css(c)]);
                    x += w;
                }
            });
            return { rects, role };
        };
    })();

    // --- Подпись первой строкой: копия api/src/utils/speaker.js (parse с nameOf, nameLike и serviceName; notName — из sceneCast.js) ---
    // Тот же разбор, что у сервера в проходе людей и в плеере сцен: игра и сервер должны узнавать говорящего одинаково, иначе во вкладке
    // человек есть, а карточка в игре его не находит. Копия, а не require: файл живёт в странице игры. Расхождение с сервером ловит
    // ingame.test.js («то же правило, что у сервера»). Словаря игры (dict) здесь нет. Поэтому неоднозначная форма («Имя: текст»,
    // «【Имя】текст», имя строкой без кавычки, «Имя「» в японском и китайском) — подпись, только если имя ведёт к человеку списка или
    // указателя (env.note). Сервер решает это словарём, и такой человек у него и так есть, а мусора («Extra Task accepted: X»,
    // «【当前目标】前往…») в карточке не будет. Регулярки цельных форм собраны один раз: «кто говорит» спрашивают раз в секунду
    const speakerLine = (() => {
        const CODE_BR = String.raw`\\[A-Za-z]+\[[^\]\n]*\]`;
        const CODE_1 = String.raw`\\[{}.|!<>^$]`;
        const CODE_BARE = String.raw`\\[A-Za-z]{1,3}(?=\\|[ 　]|$)`;
        const NOT_WIN = String.raw`(?!\\n[lcr]?[ 　]*<|\\v\[)`;
        const ANY_CODE = new RegExp(`${CODE_BR}|${CODE_1}|${CODE_BARE}`, 'gi');
        const LEAD = new RegExp(`^(?:[ 　]+|${NOT_WIN}(?:${CODE_BR}|${CODE_1}|${CODE_BARE}))+`, 'i');
        const WINDOW = /^\\n[lcr]?[ 　]*<([^<>\n]{0,40})>/i;
        const COLON = new RegExp(`^((?:${CODE_BR}|${CODE_1}|[^\\\\:：\\n「『【】"“])*?)[:：]`);
        const GLUED = new RegExp(`^((?:${CODE_BR}|${CODE_1}|[^\\\\\\s「『:：【】"“])+?)(?=[「『])`);
        const QUOTE_START = /^[ 　]*[「『"“'‘(（【[]/u;
        const MARK = /^[◆◇■□●○★☆▼▽]+[ 　]*/u;
        const UNKNOWN = /^[?？・]{1,6}$/u;
        const PUNCT = /[.,!?…。、！？，:：「」『』【】"“”（）()♡♥~～*※[\]{}<>/\\|=+#%&@^;；]/u;
        const CJK_LETTER = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u;
        const CJK_INNER = /[、。，．！？!?…‥「」『』“”（）()]/u;
        const HONORIFIC_END = /(?:さん|ちゃん|くん|さま|たん|ちゃま|どの)$/u;
        const cjkPhrase = (s) => CJK_LETTER.test(s) && (CJK_INNER.test(s) || (/\p{sc=Hiragana}$/u.test(s) && !HONORIFIC_END.test(s)));
        const VALUE = /\\v\[\d+\]/i;
        const VALUES = /\\v\[\d+\]/gi;
        // Служебное слово вместо имени («View: …», «Correct:», «Unlock Condition» ⏎ «…») — тот же список, что у сервера
        const SERVICE_WORDS = new Set(`view viewing correct incorrect wrong right condition conditions unlock unlocked unlocks lock locked test tests testing
tips tip hint hints tutorial result results status choice choices select selection menu option options setting settings config system info
information notice note notes warning caution requirement requirements reward rewards objective objectives goal mission progress complete
completed clear cleared failed failure success save load data check confirm debug yes no ok cancel skip continue next back return title
chapter episode stage level lv exp hp mp sp gold money price cost item items skill skills equipment inventory help explanation
description message notification announcement recollection gallery scene scenes answer question
посмотреть просмотр условие условия открыть разблокировать тест подсказка подсказки совет обучение результат результаты статус выбор меню
настройки система информация инфо внимание предупреждение требование требования награда цель задание задания прогресс выполнено провал
успех сохранение загрузка проверка да нет отмена далее назад эпизод уровень опыт золото деньги цена предмет предметы навык навыки
помощь справка описание сообщение воспоминания галерея сцена сцены ответ вопрос правильно неправильно верно неверно
ansehen bedingung freischalten tipp hinweis ergebnis auswahl menü einstellungen warnung belohnung ziel aufgabe fortschritt speichern laden
ja nein abbrechen weiter zurück kapitel stufe preis gegenstand fähigkeit hilfe beschreibung nachricht galerie szene antwort frage richtig falsch`.split(/\s+/));
        const FUNCTION_WORDS = new Set('for of the a an to in on at by and or with de der die das von für и в на для по или'.split(' '));
        const SERVICE_CJK = /^(?:条件|解放条件|開放条件|結果|ステータス|選択|選択肢|メニュー|設定|システム|情報|注意|警告|報酬|目標|目的|任務|クエスト|進行|進捗|達成|成功|失敗|セーブ|ロード|確認|はい|いいえ|キャンセル|次へ|戻る|ヒント|チュートリアル|説明|解説|ヘルプ|回想|ギャラリー|正解|不正解|答え|質問|当前目标|提示|任务|目标|结果|状态|选择|菜单|设置|系统|说明|帮助|奖励|解锁)[0-9０-９]*$/u;
        // Заголовок игры, а не имя: концовка («BAD END 4»), достижение, подсказка, обучение, сложность (sceneCast.notName)
        const NOT_NAME = /(?:(?:^|\s)(?:END|ENDING)|エンド)(?:\s*[#№]?\s*\d{1,3}|\s+\p{Lu})?$|^(?:TIPS?|Tutorial|Hint|Difficulty|Achievement|About\s.+|Достижение|Подсказка|Обучение|Сложность|ヒント|チュートリアル|実績|難易度)(?:\s*\d{1,3})?$/iu;
        const notName = (s) => NOT_NAME.test(String(s ?? '').replace(/^[【[{(（]+|[】\]})）]+$/g, '').trim());
        function serviceName(name) {
            const t = String(name ?? '').replace(ANY_CODE, '').normalize('NFKC').trim().toLowerCase().replace(/[\s　]*[0-9]+$/, '');
            if (!t) return false;
            if (SERVICE_CJK.test(t)) return true;
            const words = t.split(/[\s　_・-]+/u).filter(Boolean);
            return words.length > 0 && words.every((w) => SERVICE_WORDS.has(w) || FUNCTION_WORDS.has(w)) && words.some((w) => SERVICE_WORDS.has(w));
        }
        const slash = (v) => String(v ?? '').replace(/\x1b/g, '\\');
        const strip = (s) => String(s ?? '').replace(ANY_CODE, '');
        const plainName = (s) => strip(s).trim();
        const hasText = (s) => /[\p{L}\p{N}]/u.test(strip(s));
        const blank = (v) => v === undefined || v === null;
        // Похоже на имя: до 24 знаков и трёх слов, без знаков предложения, латиница — с заглавной (lower — роль «Male sailor 1»),
        // японская строка — не фраза; сокращение с точкой («Dr. Sherry») — часть имени; двое-трое через «&», «/», «,» — каждый имя
        const ABBR = /\b(Mr|Mrs|Ms|Dr|St|Lt|Sgt|Capt|Col|Gen|No|Nr|Prof|Jr|Sr|Lv)\.(?=\s|\d|$)/giu;
        const JOIN = /\s*(?:[&＆,，、/／+]|\s(?:and|und|и)\s)\s*/u;
        function nameLike(name, { lower = false } = {}) {
            const s = String(name ?? '').trim().replace(ABBR, '$1');
            if (!s) return false;
            if (UNKNOWN.test(s)) return true;
            const parts = s.split(JOIN);
            if (parts.length > 1) return parts.length <= 4 && [...s].length <= 40 && parts.every((x) => x && nameLike(x, { lower }));
            if ([...s].length > 24 || s.split(/\s+/).length > 3 || !/\p{L}/u.test(s) || PUNCT.test(s) || /^\d/.test(s)) return false;
            if (!lower && /(?:^|\s)\p{Ll}/u.test(s)) return false;
            if (cjkPhrase(s)) return false;
            return !notName(s) && !serviceName(s);
        }
        // \N[n] и \P[n] — имена героев (env.actorOf, env.partyOf); \V[n] — значение (env.varOf), повторно: значение само несёт коды
        function fillN(t, env) {
            return slash(t).replace(/\\n\[(\d+)\]/gi, (m, n) => { const v = env.actorOf ? env.actorOf(Number(n)) : undefined; return blank(v) ? '' : String(v); })
                .replace(/\\p\[(\d+)\]/gi, (m, n) => { const v = env.partyOf ? env.partyOf(Number(n)) : undefined; return blank(v) ? '' : String(v); });
        }
        function fillV(t, env, unknown) {
            let s = slash(t);
            for (let i = 0; i < 5 && VALUE.test(s); i++) s = s.replace(VALUES, (m) => { const v = env.varOf ? env.varOf(Number(m.slice(3, -1))) : undefined; return blank(v) ? unknown : slash(v); });
            return fillN(s, env);
        }
        // Имя из подписи: «\V[n]» одно — значение, рядом с буквами — украшение (звание, уровень) и выпадает
        function nameOf(raw, env) {
            const t = slash(raw);
            const bare = t.replace(VALUES, '');
            const only = !strip(bare).trim() && VALUE.test(t);
            return plainName(only ? fillV(t, env, '') : bare);
        }
        // box — окно имени MZ или '', lines — строки реплики как у игры ($gameMessage._texts). → { who, how, rows, label }; label —
        // первая строка целиком подпись (мишень касания — по её ширине)
        function parse(box, lines, env = {}) {
            const rows = (Array.isArray(lines) ? lines : []).flatMap((l) => fillN(l, env).split(/\r?\n/));
            let who = '';
            let how = '';
            let label = false;
            const b = nameOf(fillN(box || '', env), env);
            if (b) { who = b; how = 'box'; }
            if (rows.length) {
                const lead = (LEAD.exec(rows[0]) || [''])[0];
                const w = WINDOW.exec(rows[0].slice(lead.length));
                if (w) {
                    if (!who) { who = nameOf(w[1], env); how = 'window'; }
                    rows[0] = rows[0].slice(lead.length + w[0].length);
                    if (how === 'window') label = !hasText(rows[0]) && !VALUE.test(rows[0]);
                }
            }
            if (!how && rows.length) {
                const lead = (LEAD.exec(rows[0]) || [''])[0];
                const body = rows[0].slice(lead.length);
                let m;
                const accept = (form, name) => (typeof env.note === 'function' ? !!env.note(form, name) : false);
                const digit = (r) => /^[ 　]*\d/.test(strip(r));
                const said = (r) => hasText(r) || VALUE.test(r);
                if ((m = /^【([^】\n]{1,30})】/.exec(body))) {
                    const name = nameOf(m[1], env);
                    const rest = body.slice(m[0].length);
                    const fit = name && [...name].length <= 30 && !/[:：。！？!?…]/u.test(name.replace(/^[?？]+$/u, '')) && !notName(name) && !serviceName(name);
                    if (fit && (!said(rest) || accept('bracket', name))) { who = name; how = said(rest) ? 'bracket-text' : 'bracket'; rows[0] = rest.replace(/^[ 　]+/, ''); label = !said(rest); }
                    else how = '-';
                } else if ((m = COLON.exec(body))) {
                    const name = nameOf(m[1], env);
                    const rest = body.slice(m[0].length);
                    const next = rows.slice(1).find((r) => strip(r).trim()) || '';
                    if (!strip(rest).replace(/^[:：]+/, '').trim() && !VALUE.test(rest)) {
                        if (name && /\p{L}/u.test(name) && name.split(' ').length <= 3 && name.split(' ').every((x) => [...x].length <= 16)
                            && !/[\\【】「」『』()（）。！？!?…]/u.test(name) && !notName(name) && !serviceName(name) && !digit(next)) {
                            if (!/ [a-z]/.test(name) || (QUOTE_START.test(strip(next)) && accept('colon', name))) { who = name; how = 'colon'; rows[0] = rest.replace(/^[:：]+/, ''); label = true; }
                            else how = '-';
                        }
                    } else if (hasText(rest) && nameLike(name) && !digit(rest) && accept('colon', name)) {
                        who = name; how = 'inline'; rows[0] = rest.replace(/^[ 　]+/, '');
                    }
                }
                if (!how && (m = GLUED.exec(body))) {
                    const name = nameOf(m[1], env);
                    if ([...name].length <= 12 && nameLike(name) && (!CJK_LETTER.test(name) || accept('glued', name))) { who = name; how = 'glued'; rows[0] = body.slice(m[1].length); }
                }
                if (!how && rows.length > 1) {
                    const name = nameOf(body.replace(MARK, ''), env).replace(MARK, '').replace(/[:：]$/, '').trim();
                    const next = rows.slice(1).find((r) => strip(r).trim()) || '';
                    const strict = !!name && nameLike(name);
                    const quoted = QUOTE_START.test(strip(next));
                    if (name && next && !digit(next) && (strict || (quoted && nameLike(name, { lower: true })))) {
                        if (strict && quoted) { who = name; how = 'bare-quote'; rows.shift(); label = true; }
                        else if (accept('bare', name)) { who = name; how = 'bare'; rows.shift(); label = true; }
                    }
                }
                if (how === '-') how = '';
            }
            const unknown = env.unknown === undefined ? '?' : env.unknown;
            return { who, how, rows: rows.map((r) => fillV(r, env, unknown)), label };
        }
        return { parse, nameLike, serviceName, notName, SERVICE_WORDS };
    })();
    // --- «Кто есть кто» прямо в игре ---
    // Нажали на окно имени над допечатанной репликой — карточка в месте П (рядом с игрой, игра уменьшается и под карточкой не лежит):
    // лицо, имя как в окне имени, роль, «43 сцены, найдено 5», «С начала» или «Из игры», её числа (живые, из $gameVariables; строка
    // открывает чит-меню шагом с её именем в поиске), «Что дальше с ней» с одной «Показать путь» и «Её сцены» — галерея библиотеки
    // над игрой (рамка: rpg:gallery-open, игра на паузе по rpg:hold). Список людей и «Кто здесь» — в «Подсказках» (setupHints, мост
    // __rpgWhois). Данные и «Без спойлеров» — как во вкладке окна игры (services/people.js, view; nospoil в адресе игры — выбор этого
    // браузера в библиотеке): при нём только встреченные и только картинки, что не раскрывают сцен. Карточка с окна имени — быстрый
    // взгляд: авто-текст ждёт, касание по игре или Enter, пробел, Z закрывают её и реплику не листают
    function setupWhois() {
        if (!GAME_ID || !(window.__RPG && window.__RPG.hints)) return;
        let noSpoil = false;
        try { noSpoil = new URLSearchParams(location.search).get('nospoil') === '1'; } catch (e) { /* без адреса */ }
        const lang = Object.keys(UI_TEXT).find((k) => UI_TEXT[k] === T) || 'en';
        const lock = () => window.__rpgPanel || null;
        // Слова «её / его» — по полу человека; пол неизвестен — без местоимения
        const byGender = (o, p) => (o && typeof o === 'object' ? o[p && p.gender === 'f' ? 'f' : p && p.gender === 'm' ? 'm' : 'x'] : o);
        const fold = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
        // Все написания человека — к нему: имя игры и перевод, написания из прохода (spell: «Lise» и «リゼ», «Herb DoctorTobo») и
        // «она же» (aka: мысли и голос — «ケインの心の声», облики). Имена — первыми: чужое написание не перебьёт настоящее имя
        // Потом — указатель (more): все говорящие прохода, кого нет в списке из 40. Их написание не перебьёт человека списка
        const index = (people, more = []) => {
            const by = new Map();
            const put = (k, p) => { const f = fold(k); if (f && !by.has(f)) by.set(f, p); };
            for (const p of people) { put(p.src, p); put(p.name, p); }
            for (const p of people) {
                for (const s of Array.isArray(p.spell) ? p.spell : []) put(s, p);
                for (const a of Array.isArray(p.aka) ? p.aka : []) if (a) { put(a.src, p); put(a.name, p); }
            }
            for (const p of more) { put(p.name, p); put(p.src, p); for (const s of Array.isArray(p.spell) ? p.spell : []) put(s, p); }
            return by;
        };
        // Свои клетки лиц человека (сервер: cells — «лист#номер», что в репликах с именем носил он; «лист#*» — весь лист носил только он)
        const cellsOf = (all) => {
            const by = new Map();
            for (const p of all) for (const c of Array.isArray(p.cells) ? p.cells : []) if (typeof c === 'string' && !by.has(c)) by.set(c, p);
            return by;
        };
        // Имя как у сервера (sceneCast.norm): хвост в скобках («Mila (lv.12)»), номер или буква роли («Man 1», «Guard A», «村人B»), «?» и
        // скобки 【】 — прочь
        const normName = (name) => {
            let t = String(name || '').replace(/<[^>]*>/g, '').trim();
            if (t.includes('\\')) return '';
            t = t.replace(/\s*[(（].*$/, '').replace(/[?？]+$/, '').trim().replace(/^[{【[]+|[}】\]]+$/g, '').trim();
            t = t.replace(/\s+(?:\p{Lu}|\d{1,3})$|\s*[①-⑳]$|(?<=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])[A-ZＡ-Ｚ0-9０-９]$|(?<=[A-Za-z])[Ａ-Ｚａ-ｚ]$/u, '').trim();
            return /\p{L}/u.test(t) ? t : '';
        };
        let data = null;       // { people, at, by, ids }
        let loading = null;
        let pendingSince = 0;
        let pendingTimer = 0;
        // Кто уже говорил в этой игре: встречен, даже если «Путь» ещё не успел записать (первая сессия) — иначе «Зеле говорит, а её нет в списке»
        const metNow = new Set();
        // quiet — заранний запрос при реплике без окна имени (setInterval ниже): сервер только отвечает, перевод мест в очередь не ставит
        // и просмотр не отмечает (quiet=1). Раньше без окна имени людей не спрашивали вовсе: у таких игр очередь не должна начинаться
        // раньше, чем человек сам откроет карточку или список. Тихого ответа хватает, чтобы узнать говорящего; обычный запрос (окно
        // имени, карточка, список, «Подсказки») после него спрашивает заново
        let loadingQuiet = false;
        // Ответ не пришёл (ошибка, нет связи): тихий опрос раз в секунду не повторяем минимум 20 с — пока человек читает, сервер не долбим
        let failAt = 0;
        const load = (fresh = false, quiet = false) => {
            if (loading) return quiet || !loadingQuiet ? loading : loading.then(() => load(fresh));
            if (data && !fresh && (quiet || !data.quiet) && Date.now() - data.at < 60e3) return Promise.resolve(data);
            loadingQuiet = quiet;
            loading = hintsGet(`/people?lang=${lang}${quiet ? '&quiet=1' : ''}`).then((d) => {
                const people = Array.isArray(d && d.people) ? d.people : [];
                const more = Array.isArray(d && d.more) ? d.more : [];
                data = { people, more, quiet, at: Date.now(), by: index(people, more), ids: new Map([...more, ...people].map((p) => [p.id, p])), cells: cellsOf([...people, ...more]) };
                // «+1» у её чисел — от того, что было, когда игра впервые показала людей за этот запуск, а не от первого взгляда на карточку
                for (const p of people) for (const s of Array.isArray(p.stats) ? p.stats : []) if (s && !baseline.has(s.v)) { const v = varNow(s.v); if (v !== undefined) baseline.set(s.v, v); }
                // Картинки людей ещё собираются (picsPending) — переспрашиваем раз в 2 с, не дольше минуты: лица встают на место сами.
                // Повтор один на всех: список, «Кто здесь» и окно имени, что спросили людей за эти 2 с, второй цепочки не заводят
                if (d && d.picsPending) {
                    if (!pendingSince) pendingSince = Date.now();
                    if (!pendingTimer && Date.now() - pendingSince < 60e3) pendingTimer = setTimeout(() => { pendingTimer = 0; load(true, !!(data && data.quiet)).then(refreshFaces); }, 2000);
                } else pendingSince = 0;
                return data;
            }).catch(() => { if (!data) failAt = Date.now(); return data; }).finally(() => { loading = null; });
            return loading;
        };
        const sc = () => (typeof SceneManager !== 'undefined' && SceneManager._scene) || null;
        // Окно имени — по общему признаку, а не по списку свойств: у MZ своё (сцена), у MV — плагина, что окно сообщения держит в свойстве
        // «…name», «…nameWindow», «…nameBox» (Yanfly и Lunatlazur — _nameWindow, Drill — _drill_DNB_nameWindow, Saba — _messageNameWindow);
        // у FTKR у каждого окна сообщений своё. Имя карты — не оно.
        // Обход слоя окон и свойств — один раз на реплику: «кто говорит» спрашивают раз в секунду и на каждое касание, а окна плагин
        // заводит вместе с окном сообщения. Заново — другая сцена, другой список строк реплики или другое их число (движок после реплики
        // заводит $gameMessage._texts новым пустым списком, следующая реплика его наполняет) или в слое прибавилось окон
        const NAME_KEY = /name(?:box)?(?:window)?$/i;
        let boxes = null;      // { s, texts, len, n, list: [[окно сообщения, [окна имени при нём]]] }
        const nameWins = (s) => {
            const layer = (s._windowLayer && s._windowLayer.children) || [];
            let texts = null;
            try { texts = $gameMessage._texts; } catch (e) { texts = null; }
            const len = texts ? texts.length : 0;
            if (boxes && boxes.s === s && boxes.texts === texts && boxes.len === len && boxes.n === layer.length) return boxes.list;
            const mws = s._messageWindow ? [s._messageWindow] : [];
            if (typeof Window_Message === 'function') for (const w of layer) if (w instanceof Window_Message && !mws.includes(w)) mws.push(w);
            const list = mws.map((mw) => [mw, Object.keys(mw).filter((k) => NAME_KEY.test(k) && !/map/i.test(k)).map((k) => mw[k]).filter((w) => w && typeof w === 'object' && 'openness' in w)]);
            boxes = { s, texts, len, n: layer.length, list };
            return list;
        };
        const nameBox = () => {
            const s = sc();
            if (!s) return null;
            if (winShown(s._nameBoxWindow)) return s._nameBoxWindow;
            for (const [mw, wins] of nameWins(s)) {
                if (mw !== s._messageWindow && !winShown(mw)) continue;
                for (const w of wins) if (winShown(w)) return w;
            }
            return null;
        };
        // Реплика ещё печатается: касание — игре (дописать), карточку не открываем. Допечатала — движок обнуляет _textState. Пауза «\\!»
        // посреди реплики — не печать: реплика ждёт нажатия, как в конце (pause), только _textState ещё не пуст
        const typing = () => { const s = sc(); const mw = s && s._messageWindow; return !!(mw && mw._textState && !mw.pause); };
        let saidName = '';     // имя, как оно написано в окне имени: так же — в шапке карточки
        // Как окно нарисовало: коды подставлены его же convertEscapeCharacters (\\N[1] — имя героя сейчас, \\V[n] — значение), потом сняты
        // все, и без скобок («\\c» после «\\c[27]» сбрасывает цвет — буква не рисуется). Текст окна — _name (MZ), _text (Yanfly,
        // Lunatlazur, FTKR), _drill_text (Drill)
        const drawnText = (t) => String(t || '').replace(/⁠/g, '').replace(/(?:\x1b|\\)[A-Za-z]+\d*(?:\[[^\]]*\]|<[^>]*>)?|(?:\x1b|\\)[{}|.!<>^$]/g, '').replace(/\s+/g, ' ').trim();
        const rawOf = (w) => { for (const k of ['_name', '_text', '_drill_text']) if (typeof w[k] === 'string' && w[k]) return w[k]; return ''; };
        const drawnOf = (w, raw) => { let t = raw; try { if (w && typeof w.convertEscapeCharacters === 'function') t = w.convertEscapeCharacters(raw); } catch (e) { t = raw; } return drawnText(t); };
        // Имя целиком из кода (\\V[214], \\n<\\V[201]>): без кодов в нём нет букв — сервер его не знает, тут может помочь лицо
        const codedName = (raw) => /[\\\x1b][A-Za-z]+\[/.test(raw) && !/\p{L}/u.test(drawnText(raw));
        // Подпись первой строкой (окна имени нет) — то же правило, что у сервера (speakerLine.parse): \\N[n] и \\P[n] — именами героев
        // сейчас, \\V[n] — значением переменной сейчас: так окно её и нарисует
        const heroName = (n) => { try { const a = $gameActors.actor(Number(n)); return a ? a.name() : ''; } catch (e) { return ''; } };
        const partyName = (n) => { try { const a = $gameParty.members()[Number(n) - 1]; return a ? a.name() : ''; } catch (e) { return ''; } };
        const textsNow = () => { try { return ($gameMessage._texts || []).map(String); } catch (e) { return []; } };
        const msgShown = () => { try { const s = sc(); const mw = s && s._messageWindow; return !!(mw && mw.isOpen && mw.isOpen() && $gameMessage.hasText && $gameMessage.hasText()); } catch (e) { return false; } };
        // Человек списка или указателя по имени: точно, потом сведённое, как у сервера (sceneCast.norm)
        const personOf = (name) => (data && name ? data.by.get(fold(name)) || data.by.get(fold(normName(name))) || null : null);
        // Словаря игры, как у сервера, здесь нет: неоднозначная подпись («Имя: текст», имя строкой без кавычки) — подпись, только если
        // имя ведёт к человеку (note). Людей ещё не загрузили — только однозначные формы
        const sayEnv = { actorOf: heroName, partyOf: partyName, varOf: (n) => varNow(n), note: (form, name) => !!personOf(name) };
        // Кто говорит по тому, что игра показала: окно имени (у MZ и без окна — speakerName), иначе подпись первой строкой.
        // → { name, from: 'box' | 'label' | '', coded, whole } — whole: первая строка целиком подпись
        const saidNow = () => {
            try {
                const w = nameBox();
                if (w) { const raw = rawOf(w); return { name: drawnOf(w, raw), from: 'box', coded: codedName(raw) }; }
                const sp = $gameMessage.speakerName ? $gameMessage.speakerName() : '';
                if (sp) return { name: drawnOf(sc() && sc()._messageWindow, sp), from: 'box', coded: codedName(sp) };
                if (!msgShown()) return { name: '', from: '' };
                const r = speakerLine.parse('', textsNow(), sayEnv);
                return r.who ? { name: r.who, from: 'label', whole: r.label } : { name: '', from: '' };
            } catch (e) { return { name: '', from: '' }; }
        };
        const nameNow = () => saidNow().name;
        const speaker = () => {
            if (!data) return null;
            const said = saidNow();
            let p = personOf(said.name);
            // Лицо — только когда игра имени не показала (его нет, «???», имя целиком из кода): показанное имя, которого мы не знаем, — это
            // кто-то другой, чужое лицо его не перебивает. Под «Без спойлеров» лицо открывает только уже встреченного
            if (!p && (!/\p{L}/u.test(said.name) || said.coded)) {
                try {
                    const f = $gameMessage.faceName(), i = $gameMessage.faceIndex();
                    const q = f ? (data.cells && (data.cells.get(`${f}#${i}`) || data.cells.get(`${f}#*`))) || data.people.find((x) => x.face && x.face.f === f && x.face.i === i) || null : null;
                    if (q && (!noSpoil || known(q))) p = q;
                } catch (e) { p = null; }
            }
            if (p) { metNow.add(p.id); saidName = said.name && /\p{L}/u.test(said.name) ? said.name : ''; }
            return p;
        };
        const known = (p) => !!p && (p.met || metNow.has(p.id));
        // Имя из перевода «Кто есть кто» (сервер: orig — как в игре, spoil — { who: [ключи названных людей], scene: похоже на сцену }):
        // под «Без спойлеров» перевод не открывает нового — имя сцены или ещё не встреченного остаётся как в игре (то же правило, что
        // в окне, peopleView.spoiled). Ключа нет в списке — не встречен
        const spoiledTl = (x) => noSpoil && !!x && !!x.orig && !!x.spoil && (!!x.spoil.scene
            || (Array.isArray(x.spoil.who) && x.spoil.who.some((id) => !known(data && data.ids.get(id)))));
        // Окно имени на телефоне — мишень 56×29: зона нажатия не меньше 44 px, растёт вверх и вправо (вниз — реплика)
        const nameRect = (w) => {
            const r = pageRectOf(w);
            if (!r) return null;
            const h = Math.max(r.height, 44), wd = Math.max(r.width, 44);
            return { left: r.left, top: r.top + r.height - h, width: wd, height: h };
        };
        const inRect = (r, x, y) => !!r && x >= r.left && x <= r.left + r.width && y >= r.top && y <= r.top + r.height;
        // Карточку по касанию открывает человек. У безымянной роли («Man», «Guard») из указателя карточки нет; по подписи и по лицу
        // безымянная роль и из списка — касание игре: на телефоне по первой строке и лицу листают реплику, отбираем касание только ради
        // человека. box — окно имени на экране (там как раньше: роль из списка открывает свою карточку)
        const tappable = (p, box) => !!p && (!p.nameless || (!!box && !!data && data.people.includes(p)));
        // Мишень без окна имени: подпись первой строкой — где она нарисована (начало первой строки, ширина подписи); лицо реплики — слева от
        // текста (до newLineX: там окно само начинает строку после лица). Не меньше 44 px, как окно имени. Подпись растёт вверх, как окно
        // имени: под ней сама реплика, касание там на телефоне листает. Ширина — строка-подпись, как нарисована («Лорена:», «【Daichi】»);
        // имя с репликой на той же строке — только имя
        const msgTarget = () => {
            const s = sc();
            const mw = s && s._messageWindow;
            if (!mw || !msgShown()) return null;
            const r = pageRectOf(mw);
            if (!r || !mw.width) return null;
            const k = r.width / mw.width;
            const pad = mw.padding || 0;
            let x0 = 0;
            try { x0 = mw.newLineX ? Number(mw.newLineX({ rtl: false, x: 0, y: 0 })) || 0 : 0; } catch (e) { x0 = 0; }
            const said = saidNow();
            if (said.from === 'label') {
                const drawn = said.whole ? drawnOf(mw, textsNow()[0] || '') || said.name : said.name;
                let tw = 0;
                try { tw = Number(mw.textWidth(drawn)) || 0; } catch (e) { tw = 0; }
                const lh = ((mw.lineHeight && mw.lineHeight()) || 36) * k;
                const h = Math.max(44, lh);
                return { left: r.left + (pad + x0) * k, top: r.top + pad * k + lh - h, width: Math.max(44, (tw + 8) * k), height: h };
            }
            let f = '';
            try { f = $gameMessage.faceName(); } catch (e) { f = ''; }
            return f && x0 > 8 ? { left: r.left + pad * k, top: r.top + pad * k, width: Math.max(44, x0 * k), height: Math.max(44, (mw.height - pad * 2) * k) } : null;
        };
        const picOf = (p) => p.pic && (noSpoil ? p.pic.u0 || (!p.pic.spoil && p.pic.u) : p.pic.u);
        const picSig = (p) => `${p.face && p.face.f ? `${p.face.f}:${p.face.i}` : ''}|${picOf(p) || ''}|${known(p) ? 1 : 0}`;
        // Лица на экране (карточка, список, «Кто здесь»): пришли картинки (picsPending) — меняется само лицо, а не вся панель.
        // Раньше панель рисовалась заново каждые 2 с: прокрутка сбрасывалась, раскрытое «⌄» закрывалось, карточка снова спрашивала /next
        const drawn = [];      // { el, id, sig }
        function refreshFaces() {
            if (!data) return;
            for (let i = drawn.length - 1; i >= 0; i--) {
                const d = drawn[i];
                if (!d.el.isConnected) { drawn.splice(i, 1); continue; }
                const p = data.ids.get(d.id);
                if (!p || picSig(p) === d.sig) continue;
                d.sig = picSig(p);
                paintFace(d.el, p);
            }
        }
        const faceEl = (p, size) => {
            const el = mkEl('span', `_w_face${size ? ` _w_${size}` : ''}`);
            el.setAttribute('aria-hidden', 'true');
            paintFace(el, p);
            // Ещё не на странице — не выбрасываем: её только собирают. Отпавшие уходят при обновлении лиц
            if (drawn.length > 300) for (let i = drawn.length - 1; i >= 0; i--) if (!drawn[i].el.isConnected) drawn.splice(i, 1);
            drawn.push({ el, id: p.id, sig: picSig(p) });
            return el;
        };
        function paintFace(el, p) {
            el.style.backgroundImage = '';
            el.classList.remove('_px');
            el.innerHTML = '';
            const pic = picOf(p);
            const bust = () => {
                // Невстреченный — силуэт: его облик ещё спойлер. Встреченный без картинки — пиксельный бюст, а не «никто»
                if (!known(p)) { el.innerHTML = SILHOUETTE; return; }
                const a = avatarOf(p.src || p.name, p.gender);
                el.classList.add('_px');
                el.innerHTML = `<svg viewBox="0 0 16 16" shape-rendering="crispEdges">${a.rects.map(([x, y, w, c]) => `<rect x="${x}" y="${y}" width="${w}" height="1" fill="${c}"/>`).join('')}</svg>`;
            };
            if (p.face && p.face.f) {
                const c = Math.max(1, p.face.c || 4), r = Math.max(1, p.face.r || 2);
                el.style.backgroundImage = `url("${hintsUrl(`/people/face?f=${encodeURIComponent(p.face.f)}`)}")`;
                el.style.backgroundSize = `${c * 100}% ${r * 100}%`;
                el.style.backgroundPosition = `${c > 1 ? ((p.face.i % c) / (c - 1)) * 100 : 0}% ${r > 1 ? (Math.floor(p.face.i / c) / (r - 1)) * 100 : 0}%`;
            } else if (pic) {
                // Крупные пиксели — у спрайта карты: px у обычного вида, px0 у раннего («Без спойлеров»: голова из сцены ещё не найдена —
                // показан спрайт). Просто «noSpoil ? px0 : px» нельзя: у записи-спрайта (px, без u0) под замком пропали бы пиксели
                if (noSpoil && p.pic.u0 ? p.pic.px0 : p.pic.px) el.classList.add('_px');
                const img = mkEl('img');
                img.alt = '';
                img.src = hintsUrl(`/people/pic/${encodeURIComponent(pic)}`);
                // Лицо уже перерисовали (пришла картинка) — ошибка старой картинки его не трогает
                img.onerror = () => { if (!img.isConnected) return; img.remove(); bust(); };
                el.append(img);
            } else bust();
        }
        const SILHOUETTE = '<svg viewBox="0 0 24 24"><path d="M12 3.5a4.2 4.2 0 1 1 0 8.4 4.2 4.2 0 0 1 0-8.4Zm-8 17c.6-4 3.8-6.6 8-6.6s7.4 2.6 8 6.6v.5H4z"/></svg>';
        const btn = (cls, text) => { const b = mkEl('button', cls, text); b.type = 'button'; return b; };
        const chev = () => { const s = mkEl('span', '_w_chev'); s.innerHTML = icon('next'); return s; };

        // Оболочка в месте П: ручка шторки, шапка («Кто есть кто» или «‹ Подсказки» и ×), слот плашки после P, тело
        let panel = null;
        let head = null;
        let body = null;
        let slot = null;
        let quick = false;     // карточка с окна имени, первым шагом: быстрый взгляд
        let cardOf = null;     // чья карточка открыта: { p, from }
        function shell() {
            styleCodeWhois();
            if (panel) return;
            panel = mkEl('div', '_rpg_place');
            panel.id = '_whois';
            panel.setAttribute('role', 'dialog');
            panel.setAttribute('aria-label', T.whois);
            panel.style.display = 'none';
            const handle = btn('_w_handle');
            handle.setAttribute('aria-label', T.close);
            sheetDrag(handle, panel, () => { const l = lock(); if (l) l.close(); });
            head = mkEl('div', '_w_head');
            slot = mkEl('div', '_rpg_slot');
            body = mkEl('div', '_w_body');
            panel.append(handle, head, slot, body);
            keepInside(panel);
            document.body.appendChild(panel);
            // Высота шторки — по содержимому: игра поднимается к верху и уменьшается, только если не помещается
            if (typeof ResizeObserver === 'function') new ResizeObserver(() => sizeUp()).observe(panel);
        }
        const owner = () => (cardOf ? 'whois-card' : 'whois-list');
        const sizeUp = () => { const l = lock(); if (l && panel && panel.style.display !== 'none' && l.sheet()) l.size(owner(), panel.getBoundingClientRect().height); };
        const showShell = () => { if (panel) { panel.style.display = ''; sizeUp(); } };
        const hideShell = () => { if (panel) panel.style.display = 'none'; };
        // Шапка: первым шагом — заголовок, шагом — «‹ Подсказки» (куда вернёт) без заголовка: заголовок здесь само имя
        function setHead(back) {
            head.textContent = '';
            if (back) {
                const b = btn('_w_back');
                b.innerHTML = icon('prev');
                b.append(mkEl('span', '', back));
                b.addEventListener('click', () => { const l = lock(); if (l) l.back(); });
                head.append(b);
            } else head.append(mkEl('div', '_w_title', T.whois));
            const x = btn('_mk_x');
            x.innerHTML = icon('close');
            x.setAttribute('aria-label', T.close);
            x.addEventListener('click', () => { const l = lock(); if (l) l.close(); else closeAll(); });
            head.append(x);
            panel.classList.toggle('_first', !back);
        }
        // Без замка (страница без него не бывает, но тесты и старый кэш) — просто спрятать
        const closeAll = () => { hideShell(); cardOf = null; quick = false; nextAsked.clear(); };
        // Место П: карточка с окна имени поверх «Подсказок» — их шагом, поверх чит-меню — вместо него; из списка — шагом
        function place(entry, step) {
            const l = lock();
            if (!l) return '';
            l.open({ slot, ...entry }, { step });
            return l.backOf(entry.owner);
        }

        // --- Карточка ---
        let liveTimer = 0;
        const baseline = new Map();   // её числа, когда игра впервые показала людей за этот запуск (load) — для «+1»
        const varNow = (v) => { try { return $gameVariables.value(Number(v)); } catch (e) { return undefined; } };
        const shownNum = (x) => (typeof x === 'number' && Number.isFinite(x) ? String(Math.round(x * 100) / 100) : x === undefined || x === null ? '' : String(x).slice(0, 40));
        const statLabel = (s) => (s && (s.label || (!spoiledTl(s) && s.tr && s.tr[lang]) || s.name)) || '';
        function numbersBlock(p) {
            const stats = (Array.isArray(p.stats) ? p.stats : []).filter((s) => s && Number(s.v) > 0).slice(0, 8);
            if (!stats.length) return null;
            const box = mkEl('div', '_w_nums');
            box.append(mkEl('h4', '_w_h', byGender(T.whois_nums, p)));
            const lives = [];
            for (const s of stats) {
                const row = btn('_w_num');
                const val = mkEl('b', '_w_val');
                const diff = mkEl('small', '_w_diff');
                row.append(mkEl('span', '_w_lab', statLabel(s)), val, diff, chev());
                // Строка — к чит-меню: шагом «‹ Имя», в поиске её имя (там все её числа и переключатели)
                row.addEventListener('click', () => {
                    if (!window.__rpgOpenCheats) return;
                    window.__rpgOpenCheats({ query: p.src || p.name, step: true });
                });
                lives.push(() => {
                    const v = varNow(s.v);
                    if (!baseline.has(s.v) && v !== undefined) baseline.set(s.v, v);
                    val.textContent = shownNum(v);
                    const d = typeof v === 'number' && typeof baseline.get(s.v) === 'number' ? v - baseline.get(s.v) : 0;
                    diff.textContent = d ? `${d > 0 ? '+' : '−'}${shownNum(Math.abs(d))}` : '';
                });
                box.append(row);
            }
            lives.forEach((f) => f());
            clearInterval(liveTimer);
            liveTimer = setInterval(() => { if (box.isConnected) lives.forEach((f) => f()); }, 1000);
            return box;
        }
        // «Что дальше с ней»: ближайшая её сцена, которую ещё не нашли (сервер: /people/:pid/next — то же «Как открыть», что у плитки
        // с замком в окне игры). Под «Без спойлеров» место называем, только если там были. И одна «Показать путь»: к событию сцены на
        // этой карте, а нет его здесь — к ней самой, если она здесь
        const mapNow = () => { try { return $gameMap.mapId(); } catch (e) { return 0; } };
        const evOf = (s) => { const m = /^m(\d+)e(\d+)/.exec(String(s || '')); return m ? { map: Number(m[1]), ev: Number(m[2]) } : null; };
        const goal = () => window.__rpgGoal || null;
        const needMet = (n) => (n.kind === 'var' ? (n.eq ? n.now === n.want : Number(n.now) >= Number(n.want)) : n.kind === 'item' ? Number(n.now) > 0
            : n.kind === 'sw' ? n.now === (n.want !== false) : n.kind === 'self' ? !!n.now : false);
        const needText = (n) => {
            const f = T.whois_need[n.kind] || T.whois_need.other;
            const now = n.kind !== 'self' && n.now !== null && n.now !== undefined && n.kind === 'var' ? `, ${T.whois_now(n.now)}` : '';
            return `${f(spoiledTl(n) ? { ...n, name: n.orig } : n)}${now}`;
        };
        // Ответ /next — один на человека, пока карточка открыта: «‹» из чит-меню и смена человека не спрашивают сервер заново
        const nextAsked = new Map();
        const nextOf = (p) => {
            if (!nextAsked.has(p.id)) nextAsked.set(p.id, hintsGet(`/people/${encodeURIComponent(p.id)}/next?lang=${lang}`).catch(() => null));
            return nextAsked.get(p.id);
        };
        // shown — её имя, как в шапке карточки: им подписана цель (не имя того, кто говорил последним)
        function nextBlock(p, shown) {
            const box = mkEl('div', '_w_next');
            box.hidden = true;
            const here = () => {
                // Её событие на этой карте (at — события людей по сюжету: m12e3)
                const m = mapNow();
                const at = (Array.isArray(p.at) ? p.at : []).map(evOf).find((x) => x && x.map === m);
                return at && goal() && goal().can(at) ? at : null;
            };
            // rows — [{ text, spec?, name? }]: «Показать путь» стоит у той строки, куда ведёт
            const fill = (rows) => {
                box.textContent = '';
                box.append(mkEl('h4', '_w_h', byGender(T.whois_next_h, p)));
                for (const { text, spec, name } of rows) {
                    const row = mkEl('div', '_w_nrow');
                    row.append(mkEl('p', '_w_ntext', text));
                    if (spec) {
                        const b = btn('_w_btn _w_path', T.goal_show);
                        b.addEventListener('click', () => {
                            const g = goal();
                            // Цель встала — карточка закрывается: вверху плашка цели, на карте стрелка
                            if (g && g.set({ ...spec, name })) { const l = lock(); if (l) l.close(); else closeAll(); }
                        });
                        row.append(b);
                    }
                    box.append(row);
                }
                box.hidden = false;
                sizeUp();
            };
            const herRow = () => { const at = here(); return at ? { text: byGender(T.whois_here_map, p), spec: at, name: shown } : null; };
            const herself = () => { const r = herRow(); if (r) fill([r]); };
            if (!(p.scenes > p.found)) { herself(); return box; }
            nextOf(p).then((d) => {
                if (!box.isConnected) return;
                if (!d || !d.sure || !d.at) { herself(); return; }
                const place = !noSpoil || d.at.seen ? String(d.at.map || '').trim() : '';
                const need = (Array.isArray(d.need) ? d.need : []).find((n) => !needMet(n));
                const what = need ? needText(need) : T.whois_next_free;
                const text = place ? T.whois_next_at(place, what) : T.whois_next(what);
                const ev = evOf(d.ev);
                // Сцена на этой карте — путь к её событию. Сцена в другом месте, а она здесь — путь к ней, своей строкой «Она здесь»:
                // текст про сцену с кнопкой к ней самой обещал бы не то
                if (ev && goal() && goal().can(ev)) fill([{ text, spec: ev, name: d.at.event || shown }]);
                else fill([{ text }, herRow()].filter(Boolean));
            }).catch(herself);
            return box;
        }
        // Реплика на экране — для плашки «Игра на паузе» над галереей
        const lineNow = () => {
            try { return msgText($gameMessage.allText ? $gameMessage.allText() : ($gameMessage._texts || []).join(' ')).slice(0, 140); } catch (e) { return ''; }
        };
        function scenesBlock(p) {
            if (!(p.scenes > 0) || !FRAMED) return null;
            // Под «Без спойлеров» в галерее только найденные: не нашли ни одной — нечего и открывать
            if (noSpoil && !(p.found > 0)) return mkEl('p', '_w_none', byGender(T.whois_no_found, p));
            const b = btn('_w_main');
            b.innerHTML = icon('film');
            b.append(mkEl('span', '', byGender(T.whois_scenes_btn, p)));
            // Галерея библиотеки над игрой, она выбрана в «Кто в сцене»; рамка ставит игру на паузу (rpg:hold) и вернёт её на ту же реплику.
            // name и line — на чём игра стоит: имя в окне имени и реплика (карточка бывает не того, кто говорит). cast — как игра пишет её имя: по этим подписям галерея выберет её, даже если сервер ещё не сказал, чьи подписи (cast.who)
            b.addEventListener('click', () => {
                const cast = [...new Set([p.src, ...(Array.isArray(p.spell) ? p.spell : []), p.name])].filter((x) => typeof x === 'string' && x && x.length <= 80).slice(0, 12);
                const line = lineNow();
                try { window.parent.postMessage({ type: 'rpg:gallery-open', id: p.id, name: line ? nameNow().slice(0, 60) : '', line, cast }, '*'); } catch (e) { /* без рамки */ }
            });
            return b;
        }
        function renderCard(p, from) {
            shell();
            panel.classList.remove('_list');
            // Свежая запись (пришли картинки, пока была открыта другая панель): «‹» из чит-меню рисует карточку уже с лицом
            p = (data && data.ids.get(p.id)) || p;
            cardOf = { p, from };
            const l = lock();
            setHead(l ? l.backOf('whois-card') : '');
            body.textContent = '';
            const top = mkEl('div', '_w_card');
            const text = mkEl('div', '_w_who');
            // Имя — как в окне имени («Vesna»): видно, что карточка про того, кто сейчас говорит
            const shown = from === 'name' && saidName ? saidName : p.name || p.src;
            const name = mkEl('h3', '_w_name', shown);
            if (p.src && shown !== p.src) name.title = p.src;
            text.append(name);
            if (p.role) text.append(mkEl('span', '_w_role', p.role));
            // Человек из указателя (more: говорит в игре, но не в списке) — короткая карточка: сцен, чисел и «Дальше» у него нет. Открыли
            // с его имени или лица — «говорит»: видно, почему больше ничего нет
            else if (from === 'name' && !!data && !data.people.includes(p)) text.append(mkEl('span', '_w_role', T.whois_speaking));
            if (p.scenes > 0) {
                const n = mkEl('p', '_w_count', T.whois_scenes(p.scenes));
                if (p.found > 0) { n.append(', '); n.append(mkEl('b', '', T.whois_found(p.found))); }
                text.append(n);
            }
            // Шторка (телефон стоя): × — в строке имени, шапки нет
            const x = btn('_mk_x _w_cardx');
            x.innerHTML = icon('close');
            x.setAttribute('aria-label', T.close);
            x.addEventListener('click', () => { const lk = lock(); if (lk) lk.close(); else closeAll(); });
            top.append(faceEl(p), text, x);
            body.append(top);
            // «С начала» — сделанное владельцем (или его правка); без него — описание героя из самой игры. На телефоне — строкой-двумя
            // и «⌄»: раскрыть на месте
            const fact = p.start && p.start.length ? [T.whois_start, p.start.join(' ')] : p.profile ? [T.whois_from_game, p.profile] : null;
            if (fact) {
                const f = mkEl('div', '_w_fact');
                const t = mkEl('p', '_w_ftext', fact[1]);
                const more = btn('_w_more');
                more.innerHTML = icon('chevron');
                more.setAttribute('aria-label', fact[0]);
                more.setAttribute('aria-expanded', 'false');
                more.addEventListener('click', () => { const open = !f.classList.contains('_open'); f.classList.toggle('_open', open); more.setAttribute('aria-expanded', String(open)); });
                f.append(mkEl('small', '_w_from', fact[0]), t, more);
                body.append(f);
                requestAnimationFrame(() => { f.classList.toggle('_cut', t.scrollHeight > t.clientHeight + 1); });
            }
            const nums = numbersBlock(p);
            if (nums) body.append(nums);
            body.append(nextBlock(p, shown));
            const scenes = scenesBlock(p);
            if (scenes) body.append(scenes);
            showShell();
        }
        // from: 'name' — окно имени (быстрый взгляд), 'hints' — лицо в «Кто здесь» или имя в ответе, 'list' — строка списка
        function openCard(p, from = 'name') {
            if (!p) return;
            if (typeof p === 'string') { const id = p; p = data && data.ids.get(id); if (!p) { load().then((d) => { const q = d && d.ids.get(id); if (q) openCard(q, from); }); return; } }
            // Люди пришли тихим запросом (реплика без окна имени), а карточку открыли — обычный запрос, как раньше с окна имени
            if (data && data.quiet) load();
            shell();
            const l = lock();
            const was = l ? l.top() : '';
            // Карточка уже открыта — та же панель, другой человек
            if (was === 'whois-card') { quick = quick && from === 'name'; renderCard(p, from); return; }
            // Шагом — только над своими: чит-меню, «Рядом», окно обмена и «Играть вместе» прятаться под ним не умеют и легли бы друг на друга
            const step = was === 'hints' || was === 'hints-step' || was === 'whois-list';
            quick = !step && from === 'name';
            place({
                owner: 'whois-card', label: p.name || p.src,
                leave: () => { cardOf = null; quick = false; clearInterval(liveTimer); nextAsked.clear(); if (!l || l.top() !== 'whois-list') hideShell(); },
                hide: hideShell,
                show: () => { if (cardOf) renderCard(cardOf.p, cardOf.from); else showShell(); },
            }, step);
            renderCard(p, from);
        }

        // --- Список «Все люди» (шагом из «Подсказок») ---
        function renderList() {
            shell();
            panel.classList.add('_list');
            cardOf = null;
            const l = lock();
            setHead(l ? l.backOf('whois-list') : '');
            body.textContent = '';
            body.append(mkEl('p', '_ch_dim', T.whois_loading));
            showShell();
            load(true).then((d) => {
                if (!panel || cardOf || !body.isConnected) return;
                body.textContent = '';
                const people = d ? d.people : [];
                const met = people.filter(known);
                const shown = noSpoil ? met : people;
                const title = mkEl('h3', '_w_ltitle', noSpoil ? T.whois_met_title : T.whois_all_title);
                title.append(mkEl('span', '_w_n', String(shown.filter((p) => !p.nameless).length)));
                body.append(title);
                // Под замком никого не встретили — так и говорим; без замка «Пока никого» над полным списком противоречило бы ему
                if (noSpoil && !met.length) body.append(mkEl('p', '_w_sub', T.whois_empty));
                const row = (p) => {
                    const b = btn('_w_row');
                    const t = mkEl('span', '_w_rt');
                    t.append(mkEl('span', '_w_name', p.name || p.src));
                    if (p.role) t.append(mkEl('span', '_w_role', p.role));
                    b.append(faceEl(p, 'sm'), t);
                    if (p.scenes > 0) b.append(mkEl('small', '_w_rn', T.whois_scenes(p.scenes)));
                    b.append(chev());
                    b.addEventListener('click', () => openCard(p, 'list'));
                    return b;
                };
                const named = shown.filter((p) => !p.nameless);
                const groups = named.some((p) => p.group) ? ['main', 'scenes', 'minor'] : [''];
                for (const g of groups) {
                    const list = g ? named.filter((p) => (p.group || 'minor') === g) : named;
                    if (!list.length) continue;
                    if (g) { const h = mkEl('h4', '_w_grp', T.whois_grp[g]); h.append(mkEl('span', '_w_n', String(list.length))); body.append(h); }
                    const ul = mkEl('div', '_w_list');
                    list.forEach((p) => ul.append(row(p)));
                    body.append(ul);
                }
                // Безымянные («Стражник», «Женщина у колодца») — одной строкой, раскрывается на месте
                const nameless = shown.filter((p) => p.nameless);
                if (nameless.length) {
                    const fold1 = mkEl('div', '_w_fold');
                    const names = nameless.slice(0, 3).map((p) => p.name || p.src).join(', ');
                    const b = btn('_w_row _w_roles');
                    b.setAttribute('aria-expanded', 'false');
                    const t = mkEl('span', '_w_rt');
                    t.append(mkEl('span', '_w_name', T.whois_roles(nameless.length)), mkEl('span', '_w_role', nameless.length > 3 ? `${names} ${T.whois_more(nameless.length - 3)}` : names));
                    const ch = mkEl('span', '_w_chev _w_down');
                    ch.innerHTML = icon('chevron');
                    b.append(t, ch);
                    const inner = mkEl('div', '_w_list');
                    inner.hidden = true;
                    b.addEventListener('click', () => {
                        inner.hidden = !inner.hidden;
                        b.setAttribute('aria-expanded', String(!inner.hidden));
                        if (!inner.firstChild) nameless.forEach((p) => inner.append(row(p)));
                    });
                    fold1.append(b, inner);
                    body.append(fold1);
                }
                // Под замком — сколько ещё не встретили, без имён и лиц
                const unmet = people.length - met.length;
                if (noSpoil && unmet > 0) body.append(mkEl('p', '_w_sub', T.whois_unmet(unmet)));
                sizeUp();
            });
        }
        function openList() {
            const l = lock();
            const step = !!l && (l.top() === 'hints' || l.top() === 'hints-step');
            place({
                owner: 'whois-list', label: noSpoil ? T.whois_met_title : T.whois_all_link,
                leave: hideShell,
                hide: () => {},
                show: renderList,
            }, step);
            renderList();
        }

        // --- «Кто здесь» для «Подсказок»: тот, кто говорит сейчас, и встреченные с событием на этой карте ---
        // Невстреченных здесь нет вовсе, даже силуэтом (под замком и без него): лица «кто ещё будет на этой карте» выдали бы сюжет.
        // «новая»/«новый» — встречен после прошлого открытия «Подсказок»: кого видели тогда, помним в настройках игры (whoSeen)
        function here(max = 5) {
            if (!data) return [];
            const now = (() => { try { return nameBox() || msgShown() ? speaker() : null; } catch (e) { return null; } })();
            const m = mapNow();
            const onMap = (p) => (Array.isArray(p.at) ? p.at : []).some((a) => String(a).startsWith(`m${m}e`));
            const seen = gameSettings.get('whoSeen');
            const before = new Set(Array.isArray(seen) ? seen : []);
            const out = [];
            if (now && known(now)) out.push({ p: now, speaking: true });
            for (const p of data.people) {
                if (out.length >= max) break;
                if (p === now || !known(p) || p.nameless || !onMap(p)) continue;
                out.push({ p });
            }
            const met = data.people.filter(known).map((p) => p.id);
            // Первое открытие — новых нет: иначе «новые» стояли бы у всех
            if (Array.isArray(seen)) for (const x of out) x.fresh = !before.has(x.p.id);
            gameSettings.set('whoSeen', met.slice(0, 500));
            return out;
        }
        // Лицо для «Кто здесь»: кнопка, открывает карточку шагом «‹ Подсказки»
        function hereFace({ p, speaking, fresh }) {
            // «Подсказки» часто открывают раньше карточки, а стили ставила только она: лица стояли в белых кнопках браузера
            styleCodeWhois();
            const b = btn(`_w_hf${speaking ? ' _speak' : ''}`);
            // Золотая точка — у угла рамки, не на лице: сцену с ней можно открыть сейчас (сервер: ready). Не нажимается
            const wrap = mkEl('span', '_w_hfw');
            wrap.append(faceEl(p));
            if (p.ready) { const dot = mkEl('i', '_w_dot'); dot.title = byGender(T.whois_ready, p); wrap.append(dot); }
            b.append(wrap, mkEl('span', '_w_hn', p.name || p.src));
            if (speaking) b.append(mkEl('small', '_w_hs', T.whois_speaking));
            else if (fresh) b.append(mkEl('small', '_w_hs _new', byGender(T.whois_new, p)));
            b.addEventListener('click', () => openCard(p, 'hints'));
            return b;
        }
        const counts = () => {
            const people = data ? data.people : [];
            const named = people.filter((p) => !p.nameless);
            return noSpoil ? named.filter(known).length : named.length;
        };
        window.__rpgWhois = { load, here, hereFace, openCard, openList, counts, noSpoil: () => noSpoil, styled: styleCodeWhois };
        // P запоминает, кто говорил (setupSceneMarks, capture): ключ человека и написание — для «Ваших моментов с ней» в окне игры.
        // Данных людей ещё нет (окно имени не показывалось) — без него
        window.__rpgWhoNow = () => { const p = speaker(); return p ? { id: p.id, src: p.src || p.name || '' } : null; };
        // Лицо в «Ранее в игре» (рамка библиотеки, RecapPlate): плашка закрылась — карточка этого человека здесь, в игре. Окно игры
        // под рамкой, вкладку оттуда не открыть
        window.addEventListener('message', (e) => {
            if (e.source !== window.parent || !e.data || e.data.type !== 'rpg:whois-card' || !e.data.id) return;
            openCard(String(e.data.id).slice(0, 80), 'recap');
        });

        // Реплика или окно имени появились — данные заранее: первое же нажатие на имя (окно, подпись первой строкой) или лицо откроет
        // карточку; и запоминаем, кто говорит: он встречен. Один раз на браузер — тихая строка «Нажмите на имя — кто это» (столбик С),
        // когда нажатие и правда откроет карточку, пока не на картинке сцены и не под «Скрыть»
        const tapOn = () => gameSettings.get('nameTap') !== false;
        let hinted = false;
        try { hinted = !!localStorage.getItem('rpgfix_name_hint'); } catch (e) { hinted = true; }
        const bigPicture = () => {
            try {
                const kids = SceneManager._scene._spriteset._pictureContainer.children;
                return kids.some((s) => s.visible && s.opacity > 0 && s.bitmap && s.bitmap.width * Math.abs(s.scale.x) >= Graphics.width * 0.6);
            } catch (e) { return false; }
        };
        setInterval(() => {
            const w = nameBox();
            if (!w && !msgShown()) return;
            // Реплика без окна имени — тихо (раньше такая реплика людей не спрашивала); окно имени после тихого ответа — обычный запрос,
            // как раньше
            const quiet = saidNow().from !== 'box';
            if ((!data || (data.quiet && !quiet)) && !loading) { if (!data && Date.now() - failAt < 20e3) return; load(false, quiet); return; }
            const p = data ? speaker() : null;
            if (!tappable(p, w) || hinted || !tapOn() || typing() || cleanView || bigPicture() || hintWaits()) return;
            hinted = true;
            try { localStorage.setItem('rpgfix_name_hint', '1'); } catch (e) { /* без хранилища — один раз за запуск */ }
            gameNote(T.whois_tap_hint, 4000);
        }, 1000);
        // Нажатие на окно имени — карточке, не игре: всё касание целиком (и щелчок мыши, что браузер шлёт следом), иначе реплика
        // перелистнулась бы под карточкой. Касание по игре при быстрой карточке закрывает её и тоже не листает; карточка шагом из
        // «Подсказок» касание отдаёт игре (в MV и MZ касание по карте — идти туда)
        let held = null;   // { until, person | null }
        window.addEventListener('pointerdown', (e) => {
            held = null;
            if (!e.isPrimary || (e.button !== undefined && e.button > 0)) return;
            const at = (sel) => !!(e.target && e.target.closest && e.target.closest(sel));
            const open = !!panel && panel.style.display !== 'none';
            if (open && quick && !at('#_whois')) {
                const l = lock();
                if (l) l.close(); else closeAll();
                // По нашим кнопкам (⚙, «?» у числа) касание идёт им; по игре — нет: реплика не листается
                if (at(`${OUR_UI}, ${OUR_LAYERS}`)) return;
                held = { person: null, until: 0 };
            } else if (!(window.__rpgPanic && window.__rpgPanic.isOn())) {
                // Окно имени — только когда нажали в саму игру: поверх него бывают наши окна (перемотка во весь экран, «?» у ввода
                // числа, клавиши) — нажатие им, а не карточке под ними. Зона джойстика — игре: на телефоне она и лежит над окном имени
                if ((at(OUR_UI) && !at('#_stick_zone, #_stick')) || at(OUR_LAYERS)) return;
                // Открыто меню ⚙ — нажатие мимо только закрывает его (setupMenuAway)
                if (!tapOn() || typing() || document.getElementById('_sys_panel')?.classList.contains('_open')) return;
                // Ответы слева лежат поверх окна имени — касание им
                if (typeof Window_Selectable !== 'undefined' && sc()?._windowLayer?.children.some((l) => l instanceof Window_Selectable && l.active && winShown(l) && inRect(pageRectOf(l), e.clientX, e.clientY))) return;
                const w = nameBox();
                const t = w ? nameRect(w) : msgTarget();
                const p = t && inRect(t, e.clientX, e.clientY) ? speaker() : null;
                if (!tappable(p, w)) return;
                held = { person: p, until: 0 };
            } else return;
            e.stopImmediatePropagation();
            if (e.cancelable) e.preventDefault();
        }, { capture: true, passive: false });
        ['pointermove', 'pointerup', 'pointercancel', 'touchstart', 'touchmove', 'touchend', 'mousedown', 'mousemove', 'mouseup', 'click'].forEach((type) => window.addEventListener(type, (e) => {
            if (!held || (held.until && Date.now() > held.until)) { held = null; return; }
            e.stopImmediatePropagation();
            if (e.cancelable) e.preventDefault();
            if (type === 'pointerup' && !held.until) {
                if (held.person) openCard(held.person, 'name');
                // Щелчок и «мышь» после касания приходят следом — их тоже не отдаём
                held.until = Date.now() + 450;
            }
        }, { capture: true, passive: false }));
        // Escape — шаг назад; Enter, пробел и Z при быстрой карточке — закрыть, а не листать реплику
        window.addEventListener('keydown', (e) => {
            const open = !!panel && panel.style.display !== 'none';
            // Плашка после P в слоте панели: Esc и Enter в поле подписи — ей (отменить, подписать), а не шаг назад
            if (!open || (e.target && e.target.closest && e.target.closest('#_shot'))) return;
            const shut = e.key === 'Escape' || (quick && (e.key === 'Enter' || e.key === ' ' || e.code === 'KeyZ'));
            // Фокус на кнопке карточки (клавиатурой до «Её сцены») — Enter и пробел нажимают её, а не закрывают карточку
            const own = e.target && e.target.closest && e.target.closest('input, textarea, #_whois button');
            if (!shut || (own && e.key !== 'Escape')) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            const l = lock();
            if (!l) closeAll();
            else if (e.key === 'Escape') l.back();
            else l.close();
        }, true);
    }

    // --- Клавиши самой игры — окну библиотеки ---
    // «Ранее в игре» (frontend RecapPlate) напоминает и клавиши этой игры: те, что её плагины вешают на свои действия, с подписями,
    // как на экранной панели (KEY_CAPTION). Узнать их можно только здесь, в игре, — после загрузки плагинов присылаем их рамке
    // (rpg:keys), а та помнит их до следующего раза. Наши (P, Backspace, H, A, V, M, T) — не её
    const KEY_NAMES = { 9: 'Tab', 13: 'Enter', 16: 'Shift', 17: 'Ctrl', 18: 'Alt', 32: 'Space', 33: 'PgUp', 34: 'PgDn', 35: 'End', 36: 'Home', 45: 'Ins', 46: 'Del' };
    function ownGameKeys() {
        const map = (typeof Input !== 'undefined' && Input.keyMapper) || {};
        const ours = new Set([80, 8, 72, ...keyHelp.map((k) => k.keyCode)]);
        const out = [];
        for (const code of Object.keys(map)) {
            const kc = Number(code), name = map[code];
            if (typeof name !== 'string' || !name || ours.has(kc) || KEY_STANDARD.has(name) || KEY_DEV_NAMES.has(name.toLowerCase())) continue;
            // Плагины «всей клавиатуры» вешают буквы на все клавиши подряд — это не действия игры
            if (name.length === 1) continue;
            const label = (kc >= 48 && kc <= 57) || (kc >= 65 && kc <= 90) ? String.fromCharCode(kc) : KEY_NAMES[kc];
            if (!label) continue;
            out.push({ k: label, c: KEY_CAPTION[name] || name.replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().slice(0, 30) });
        }
        return out.slice(0, 10);
    }
    function setupKeysRelay() {
        if (!FRAMED) return;
        const send = () => { try { window.parent.postMessage({ type: 'rpg:keys', keys: ownGameKeys() }, '*'); } catch (e) { /* без рамки */ } };
        setTimeout(send, 30e3);
        setTimeout(send, 5 * 60e3);
    }

    function initUltimateFixes() {
        // Вид наших окон — первым: плашка сохранения и меню ⚙ появляются сразу
        setupUiLook();
        // Место П — до всех панелей, что в нём встают (карточка, «Подсказки», чит-меню)
        setupPanelPlace();
        // «Человек здесь» и жесты двух пальцев — раньше всех: каждый следующий слушатель касание может забрать себе («Картинка без текста»,
        // карточка по имени, перехватчик setupTouchModeToggle), и библиотека запиралась посреди игры, а «скрыть» двумя пальцами не прятало
        setupActive();
        setupTwoFingers();
        // Окно «Где были эти цифры» закрывается касанием мимо — слушает раньше перехватчика касаний (setupTouchModeToggle), он
        // глотает касания по игре на телефоне; и раньше «Кто есть кто»: тот забирает нажатие на окно имени целиком
        setupCodeHelp();
        // Нажатие на окно имени («Кто есть кто») — раньше всех, кто слушает касания: иначе реплика перелистнулась бы под карточкой
        setupWhois();
        // Нажатие мимо «Рядом» — тоже раньше «касание — дальше» (setupTapToRead)
        const nearTouches = setupNearOutside();
        applyConsoleFixes();
        applyCoreEnginePatches();
        setupBrowserStubs();
        fixDevicePixelRatio();
        setupModernViewport();
        setupBigPictures();
        applyPerformanceOptimizations();
        setupSecureAudio(); 
        // Слушает касания на window раньше перехватчика касаний (setupTouchModeToggle)
        setupWakeLock();
        setupCloudSaves();
        setupGameStorage();
        setupGameExit();
        setupUIAndGamepad();
        setupPadKeys();
        setupLoadingHint();
        setupMouseIdle();
        setupTextSkip();
        setupCleanView();
        // Правая кнопка мыши — раньше касаний (setupTapToRead): она не «дальше»
        setupMouseReading();
        setupTapToRead();
        setupTurbo();
        setupMute();
        setupTranslationFont();
        setupSelfTest();
        setupTranslationDisplay();
        setupTranslationWrap();
        setupTranslationLabels();
        setupTranslationParts();
        setupFpsMonitor();
        setupSpikeDiagnostics();
        // До setupTouchModeToggle: его перехватчик глотает касания
        setupMenuAway();
        nearTouches();
        setupTouchModeToggle();
        injectCheats();
        setupSceneMarks();
        // После setupSceneMarks: оба оборачивают окно ответов, и значки «что будет» считаются раньше кнопок
        setupAnswers();
        setupKeysRelay();
        setupSlotLaunch();
        setupPanic();
        holdHook();
        setupLibraryHold();
        setupTogether();
        setupGhosts();
        console.log('✅ RPG-Fixes Ultimate v4.1 успешно загружен!');
    }

    // ============================================================================
    // ПАТЧ ДЛЯ ПЛАГИНА TS_ADVsystem / TS_Decode (ПРАВИЛЬНЫЙ PROTOTYPE)
    // ============================================================================
    var aggressiveAdvPatch = setInterval(function() {
        if (typeof ADV_System === 'undefined' || !ADV_System || !ADV_System.prototype) return;
        clearInterval(aggressiveAdvPatch);
        console.log('[RPG Fixes] ADV_System.prototype patch activated!');

        // 1. localFileDirectoryPath — всегда возвращает 'scenario/'
        Object.defineProperty(ADV_System.prototype, 'localFileDirectoryPath', {
            value: function() { return 'scenario/'; },
            writable: false,
            configurable: false
        });

        // 2. УМНЫЙ fileLoad: перебор расширений, XHR и XOR-дешифровка
        ADV_System.prototype.fileLoad = function(filename) {
            // На веб-серверах важен регистр и точное расширение
            var variants = [
                'scenario/' + filename + '.txt',
                'scenario/' + filename + '.sl',
                'Scenario/' + filename + '.txt',
                'Scenario/' + filename + '.sl'
            ];
            
            var file_data = '';
            var successUrl = '';
            
            // Пробуем найти файл по всем вариантам путей
            for (var i = 0; i < variants.length; i++) {
                var xhr = new XMLHttpRequest();
                xhr.open('GET', variants[i], false); 
                xhr.overrideMimeType('text/plain; charset=utf-8');
                try {
                    xhr.send();
                    // Сервер по IPv4 может вернуть статус 200 (ОК) или 0 (если CORS/локалка)
                    if (xhr.status === 200 || xhr.status === 0) {
                        if (xhr.responseText) {
                            file_data = xhr.responseText;
                            successUrl = variants[i];
                            break; // Файл найден!
                        }
                    }
                } catch(e) { }
            }
            
            if (!file_data) {
                console.error('[RPG Fixes] 🔴 Сценарий не найден (404) ни в одном из форматов:', filename);
                return '';
            }
            
            console.log('[RPG Fixes] 🟢 Сценарий скачан:', successUrl);
            
            // Шифр TS_Decode — по самому файлу, а не по параметру «Decode»: у Clockwork Vale он «true», а сценарии — обычный .txt
            // (её TS_Decode.js переписан без шифра). В обычном тексте есть строки-макросы «@…»; в зашифрованном зашифрован
            // и перевод строки — таких строк нет. Не вышло ни так, ни так — текст как есть. Правило то же, что у галереи
            // (services/galleryAdv.js): строка после trim() начинается с «@». Файл без макросов (реплики без «@») узнаём по
            // знакам: у зашифрованного почти все знаки ≥0x80, после XOR — почти все <0x80; японский текст ≥0x80 и так — его
            // узнаём по переводу строки: в зашифрованном его нет, после XOR он есть. Порядок проб у галереи для .sl
            // другой (там XOR первым), но файл однозначен, результат тот же
            var looksPlain = function(s) {
                var rows = s.split('\n');
                for (var r = 0; r < rows.length; r++) if (rows[r].trim().charAt(0) === '@') return true;
                return false;
            };
            if (!looksPlain(file_data)) {
                var key = 255;
                if (typeof PluginManager !== 'undefined') {
                    var k = parseInt((PluginManager.parameters('TS_Decode') || {})['Key'], 10);
                    if (k > 0 && k < 65536) key = k;
                }
                // По знаку UTF-16, как TS_Decode.js (split('')): эмодзи — два знака, каждый XOR ключ
                var out = [];
                for (var j = 0; j < file_data.length; j++) out.push(String.fromCharCode(file_data.charCodeAt(j) ^ key));
                var decoded = out.join('');
                var high = function(t) { var n = 0; for (var q = 0; q < t.length; q++) if (t.charCodeAt(q) >= 128) n++; return n; };
                if (looksPlain(decoded) || (high(file_data) * 2 > file_data.length && high(decoded) * 2 < decoded.length) ||
                    (file_data.indexOf('\n') < 0 && decoded.indexOf('\n') >= 0)) {
                    file_data = decoded;
                    console.log('[RPG Fixes] 🔓 Текст сценария успешно расшифрован!');
                }
            }

            return file_data;
        };
        console.log('[RPG Fixes] ADV_System.fileLoad + localFileDirectoryPath patched!');
    }, 10);
    setTimeout(function() { clearInterval(aggressiveAdvPatch); }, 15000);

    // ============================================================================
    // --- УЛЬТИМАТИВНЫЙ ФИКС ВИДЕО ДЛЯ IOS ---
    // ============================================================================

    // 1. Перехватываем само рождение видео-элемента (самый надежный способ для iPhone)
    const _origCreateElement = document.createElement;
    document.createElement = function(tagName, options) {
        const el = _origCreateElement.call(this, tagName, options);
        if (tagName && tagName.toLowerCase() === 'video') {
            // Намертво прибиваем атрибуты до того, как Safari о них узнает
            el.setAttribute('playsinline', 'playsinline');
            el.setAttribute('webkit-playsinline', 'playsinline');
            el.setAttribute('disablePictureInPicture', 'true');
            el.controls = false; // Отключаем элементы управления плеера
            ownTrack(el);        // ролик может пойти и без play() (autoplay), и мимо страницы: «Скрыть» и «Без звука» должны его знать
        }
        return el;
    };

    // 2. Запуск ролика. Движок включает ролик из игрового цикла, а не из касания, и iPhone
    //    отказывал ролику со звуком — rpg-fixes тогда имитировал конец, и ролик пропускался.
    //    Теперь ролик, начатый до первого касания, идёт без звука, а касание возвращает звук
    //    (unlockVideo в setupSecureAudio); после первого касания плеер играет со звуком сам
    const _originalVideoPlay = HTMLVideoElement.prototype.play;
    // Заглушены нами: звук им вернёт следующее касание. Слабые ссылки: ролик сцены, которую давно закрыли,
    // не должен висеть в памяти вместе с текстурой
    const mutedVideos = new WeakSet();
    const mutedState = { touched: false, list: [] };
    // «Без звука» владельца: прежнее muted каждого ролика, чтобы выключение вернуло именно его, и слабый список
    // роликов, прошедших через play() (в памяти, не на странице). Общий через window: setupMute стоит выше по файлу
    function ownStore() { return window.__rpgOwn || (window.__rpgOwn = { prev: new WeakMap(), seen: new WeakSet(), list: [] }); }
    function ownRemember(v) {
        const own = ownStore();
        // Звук, отложенный выключением «Без звука» (ролик стоял), снова под «Без звука»: прежнее muted — то отложенное
        if (v.__rpgOwnPending !== undefined) { own.prev.set(v, v.__rpgOwnPending); v.__rpgOwnPending = undefined; }
        if (!own.prev.has(v)) own.prev.set(v, v.muted);
        ownTrack(v);
    }
    function ownTrack(v) {
        const own = ownStore();
        if (!own.seen.has(v)) { own.seen.add(v); own.list.push(typeof WeakRef === 'function' ? new WeakRef(v) : { deref: () => v }); }
    }
    const markMuted = (v) => { if (!mutedVideos.has(v)) { mutedVideos.add(v); mutedState.list.push(typeof WeakRef === 'function' ? new WeakRef(v) : { deref: () => v }); } };
    // iPhone (Safari, не Chrome): ролик без звука, которого нет на странице, до касания не двигается.
    // Кладём на страницу незаметной точкой, пока играет. И ролик со звуком тоже: «Без звука» заглушит его на ходу,
    // а перенос уже идущего ролика на страницу WebKit делает с запинкой (откат на секунду и замирание титула).
    // Только ролику вообще без родителя: из чужого контейнера, который плагин ещё вставит, его бы вынуло.
    // Свой стиль возвращаем при уборке и когда ролик забрал плагин — иначе его ролик остался бы точкой
    const isSafari = () => { const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || ''; return /AppleWebKit/.test(ua) && !/Chrome|Chromium|CriOS|Edg|Android/.test(ua); };
    const parkVideo = (v) => {
        if (v.parentNode || v.__rpgDot || !document.body || !isSafari()) return;
        // По свойствам, не cssText целиком: плагин после play() ставит ролику свои position, width, opacity — откат всего
        // стиля затёр бы их. Возвращаем только то, что ещё стоит нашим
        const dot = { position: 'fixed', left: '0', bottom: '0', width: '1px', height: '1px', opacity: '.01', 'pointer-events': 'none' };
        const was = {};
        Object.keys(dot).forEach(p => { was[p] = [v.style.getPropertyValue(p), v.style.getPropertyPriority(p)]; v.style.setProperty(p, dot[p]); dot[p] = v.style.getPropertyValue(p); });
        document.body.appendChild(v);
        const drop = () => {
            ['pause', 'ended', 'emptied'].forEach(t => v.removeEventListener(t, drop));
            v.removeEventListener('timeupdate', moved);
            v.__rpgDot = null;
            // Только наша точка: если ролик за это время забрал плагин, из его контейнера не вынимаем
            if (v.parentNode === document.body) v.parentNode.removeChild(v);
            Object.keys(dot).forEach(p => {
                if (v.style.getPropertyValue(p) !== dot[p]) return;
                if (was[p][0]) v.style.setProperty(p, was[p][0], was[p][1]); else v.style.removeProperty(p);
            });
        };
        const moved = () => { if (v.parentNode !== document.body) drop(); };
        v.__rpgDot = drop;
        ['pause', 'ended', 'emptied'].forEach(t => v.addEventListener(t, drop));
        v.addEventListener('timeupdate', moved);
    };
    HTMLVideoElement.prototype.play = function() {
        // Дублируем защиту на всякий случай
        this.setAttribute('playsinline', 'playsinline');
        this.setAttribute('webkit-playsinline', 'playsinline');

        // Отказ решает только последний вызов play() у ролика. Движок и плагины зовут play() по нескольку раз
        // подряд (PIXI сам, когда ролик стал текстурой, потом плагин; плагин после отказа сам глушит ролик и
        // зовёт снова). Отказы прежних вызовов приходят позже, когда ролик уже идёт без звука; раньше на каждый
        // из них имитировался конец — плагин заставки титула по нему останавливал и прятал ролик, и титул был пустым
        // После касания звук можно вернуть: ролик, заглушённый раньше и остановленный, запускаем со звуком
        ownTrack(this);
        if (this.__rpgOwnPending !== undefined && !window.__rpgOwnerMute) { this.muted = this.__rpgOwnPending; this.__rpgOwnPending = undefined; }
        // Свой ролик «экран не гаснет» (muteAll запускает его снова после «Скрыть») не глушим и здесь — как в setupMute
        if (window.__rpgOwnerMute && this.id !== '_wake_video') { ownRemember(this); this.muted = true; }
        else if (mutedState.touched && this.muted && mutedVideos.has(this)) { this.muted = false; mutedVideos.delete(this); }
        const call = this.__rpgPlayCall = (this.__rpgPlayCall || 0) + 1;
        const asked = { muted: this.muted };
        const superseded = () => call !== this.__rpgPlayCall;
        // Ролик, который за это время запустили другим путём, не останавливаем ложным концом
        const fakeEnd = () => { if (!superseded() && this.paused) this.dispatchEvent(new Event('ended')); };
        const promise = _originalVideoPlay.apply(this, arguments);

        parkVideo(this);

        if (promise !== undefined) {
            promise.catch(error => {
                // Запуск прервали паузой или следующим роликом — это не отказ. Раньше и тут
                // имитировался конец, и мог оборваться уже следующий ролик
                if (error && error.name === 'AbortError') return;
                if (superseded()) {
                    // Плагин сам заглушил ролик после отказа и запустил снова — звук ему вернёт касание, как нашим
                    if (error && error.name === 'NotAllowedError' && !asked.muted && this.muted) markMuted(this);
                    return;
                }
                // Последний запуск отказан: ролик не идёт, точка ему не нужна (иначе остался бы на странице)
                if (this.__rpgDot) this.__rpgDot();
                if (error && error.name === 'NotAllowedError' && !this.muted) {
                    this.muted = true;
                    markMuted(this);
                    parkVideo(this);
                    const retry = _originalVideoPlay.call(this);
                    if (retry && retry.catch) retry.catch(error2 => { if (!error2 || error2.name !== 'AbortError') fakeEnd(); });
                    return;
                }
                console.warn('[RPG-Fixes] Видео не запустилось:', error);
                // Совсем не играет — имитируем конец, чтобы игра не зависла. Но не если за это время ролик запустили снова
                setTimeout(fakeEnd, 100);
            });
        }
        return promise;
    };

    // 3. MV на телефонах всегда просит ролик в .mp4, а в сборках для Windows ролики только
    //    .webm — на iPhone каждый ролик MV упирался в 404 и пропускался. Safari играет WebM
    //    с iOS 17.4, так что просим .webm всегда, когда браузер его умеет. MZ так и делает сам
    let canWebm = false;
    try { canWebm = !!_origCreateElement.call(document, 'video').canPlayType('video/webm'); } catch (_) {}
    const videoExtTimer = setInterval(() => {
        if (typeof Game_Interpreter === 'undefined' || typeof Utils === 'undefined') return;
        clearInterval(videoExtTimer);
        if (Utils.RPGMAKER_NAME === 'MZ') return;
        Game_Interpreter.prototype.videoFileExt = () => (canWebm ? '.webm' : '.mp4');
    }, 50);
    setTimeout(() => clearInterval(videoExtTimer), 30000);

    // 4. Библиотека iphone-inline-video из MV нужна была iPhone до iOS 10, где видео внутри
    //    страницы не играло: она подменяет плееру play() и сама листает кадры. Старый iPhone
    //    она узнаёт по признаку, который есть только у Safari, — у любого другого браузера
    //    с iPhone в User-Agent она включается зря и ломает ролик. Где браузер играет видео
    //    внутри страницы сам, отключаем её
    if ('playsInline' in HTMLVideoElement.prototype) {
        const inlineVideoTimer = setInterval(() => {
            if (typeof window.makeVideoPlayableInline !== 'function') return;
            clearInterval(inlineVideoTimer);
            window.makeVideoPlayableInline = function() {};
        }, 20);
        setTimeout(() => clearInterval(inlineVideoTimer), 30000);
    }

   // ============================================================================
    // 🛡️ БРОНЯ ОТ ПОВРЕЖДЕННЫХ СЕЙВОВ И ОШИБОК ПЛАГИНОВ (V5 HYPER-SPEED)
    // ============================================================================
    const saveFixInterval = setInterval(() => {
        
        // 1. Лечим ядро StorageManager (global -> array). Пустой или повреждённый общий список
        //    сейвов, настройки и данные плагинов — не повод падать, подставляем пустые. А сами
        //    сейвы (file1, file2…) не трогаем: раньше повреждённый сейв тоже подменялся пустым
        //    объектом, игра «загружала» пустоту — $gameSystem и $gameParty пропадали, и дальше
        //    она падала. Без подмены MZ честно отвечает, что загрузить не удалось
        if (window.StorageManager && window.StorageManager.loadObject && !window.StorageManager.loadObject._isSafe) {
            const origLoad = window.StorageManager.loadObject;
            window.StorageManager.loadObject = function(saveName) {
                const loading = origLoad.apply(this, arguments);
                if (/^file\d+$/.test(saveName)) return loading;
                return loading.then(contents => {
                    if (saveName === 'global') return (contents && Array.isArray(contents)) ? contents : [];
                    return contents || {}; 
                }).catch(e => {
                    return saveName === 'global' ? [] : {};
                });
            };
            window.StorageManager.loadObject._isSafe = true;
            console.log('[RPG Fixes] 🛡️ Ядро StorageManager защищено (global -> array)');
        }

        // 2. Лечим плагин UTA_CommonSaveMZ
        if (window.utakata && window.utakata.CommonSave && !window.utakata.CommonSave._isSafe) {
            const origLoadS = window.utakata.CommonSave.loadCommonSaveSwitches;
            window.utakata.CommonSave.loadCommonSaveSwitches = function(contents) {
                if (!contents) return;
                return origLoadS.apply(this, arguments);
            };
            const origLoadV = window.utakata.CommonSave.loadCommonSaveVariables;
            window.utakata.CommonSave.loadCommonSaveVariables = function(contents) {
                if (!contents) return;
                return origLoadV.apply(this, arguments);
            };
            window.utakata.CommonSave._isSafe = true;
            console.log('[RPG Fixes] 🛡️ Плагин UTA_CommonSaveMZ вылечен');
        }

        // 3. Железобетонная защита от краша NUUN_SaveScreen (Восстанавливающийся щит)
        if (window.DataManager && window.DataManager.loadBackground && !window.DataManager.loadBackground._isSafe) {
            const origLoadBg = window.DataManager.loadBackground;
            window.DataManager.loadBackground = function(savefileId) {
                if (!this._globalInfo || !this._globalInfo[savefileId]) return null;
                try { return origLoadBg.apply(this, arguments); } catch(e) { return null; }
            };
            window.DataManager.loadBackground._isSafe = true;
            console.log('[RPG Fixes] 🛡️ DataManager.loadBackground (NUUN) вылечен');
        }

        // Патчим отрисовку фона. Метод фона берём в момент вызова, а не запоминаем:
        // щит встаёт раньше плагинов, и запомненный заранее метод меню обходил бы их
        // обёртки — в Ashen Crown экран сохранения из-за этого падал (плагин Drill
        // не находил фона, который создаёт его обёртка)
        if (window.Scene_File && window.Scene_File.prototype.createBackground && !window.Scene_File.prototype.createBackground._isSafe) {
            const ownBg = Object.prototype.hasOwnProperty.call(window.Scene_File.prototype, 'createBackground') ? window.Scene_File.prototype.createBackground : null;
            window.Scene_File.prototype.createBackground = function() {
                try {
                    (ownBg || Object.getPrototypeOf(window.Scene_File.prototype).createBackground).apply(this, arguments);
                } catch(e) {
                    console.warn('[RPG Fixes] 🛡️ Предотвращен краш фона меню сохранений:', e);
                    if (!this._backgroundSprite) {
                        this._backgroundSprite = new window.Sprite(); 
                        this.addChild(this._backgroundSprite);
                    }
                }
            };
            window.Scene_File.prototype.createBackground._isSafe = true;
            console.log('[RPG Fixes] 🛡️ Scene_File.createBackground защищен');
        }

        // Плагины от MV 1.6 (Community_Basic) в конце зовут Graphics.setErrorMessage, setShowErrorDetail,
        // setProgressEnabled, а у старого ядра MV их нет: плагин падал на последних строках (Hollow Spire, The Lantern Road…).
        // Как и в самой игре, это лишь настройки экрана ошибки — пустые функции, чтобы плагин дошёл до конца
        if (window.Graphics && !window.Graphics._errorApiPatched && typeof window.Graphics.printError === 'function') {
            for (const name of ['setErrorMessage', 'setShowErrorDetail', 'setProgressEnabled']) {
                if (typeof window.Graphics[name] !== 'function') window.Graphics[name] = function () {};
            }
            window.Graphics._errorApiPatched = true;
        }

        // 4. Шрифты MV: не ждать вечно шрифт, который не загрузится (нет файла, битый), и не
        //    бросать медленный. Раньше через секунду любой недогрузившийся шрифт считался
        //    «мёртвым»: у Ironhold Keep он весит 7,5 МБ, и на телефоне меню титула
        //    рисовалось запасным шрифтом. Теперь смотрим, что с ним на самом деле:
        //    загрузился — дальше, ошибка или его вовсе нет — дальше без него,
        //    грузится — ждём, но не дольше 20 секунд
        if (window.Graphics && typeof window.Graphics.isFontLoaded === 'function' && !window.Graphics._fontPatchActive) {
            const _origIsFontLoaded = window.Graphics.isFontLoaded;
            const fontWaitStart = Date.now();
            const skipped = new Set();
            const fontState = (name) => {
                const want = String(name).replace(/["']/g, '').toLowerCase();
                const faces = [];
                try {
                    document.fonts.forEach(f => { if (f.family.replace(/["']/g, '').toLowerCase() === want) faces.push(f); });
                } catch (_) { return 'unknown'; }
                if (!faces.length) return 'missing';
                if (faces.some(f => f.status === 'loaded')) return 'loaded';
                if (faces.every(f => f.status === 'error')) return 'error';
                // Объявлен, но никто его ещё не попросил — просим сами, иначе ждали бы зря
                faces.forEach(f => { if (f.status === 'unloaded') f.load().catch(() => {}); });
                return 'loading';
            };
            const skip = (name, why) => {
                if (!skipped.has(name)) {
                    skipped.add(name);
                    console.warn(`[RPG Fixes] 🛡️ Шрифт ${name}: ${why} — игра стартует без него`);
                }
                return true;
            };

            window.Graphics.isFontLoaded = function(name) {
                if (_origIsFontLoaded.apply(this, arguments)) return true;
                const state = fontState(name);
                if (state === 'loaded') return true;
                if (state === 'error') return skip(name, 'файл не загрузился');
                if (state === 'missing') return skip(name, 'игра его не объявила');
                if (Date.now() - fontWaitStart > 20000) return skip(name, 'не догрузился за 20 секунд');
                return false;
            };
            window.Graphics._fontPatchActive = true;
            console.log('[RPG Fixes] 🛡️ Защита шрифтов (MV) активирована');
        }

        // 5. Защита от вечной загрузки при пропавших шрифтах (Для новых игр MZ)
        if (window.FontManager && window.FontManager.startLoading && !window.FontManager._fontPatchActive) {
            window.FontManager.startLoading = function(family, url) {
                const source = "url(" + url + ")";
                const font = new FontFace(family, source);
                this._urls[family] = url;
                this._states[family] = "loading";
                font.load()
                    .then(() => {
                        document.fonts.add(font);
                        this._states[family] = "loaded";
                    })
                    .catch((e) => {
                        console.warn(`[RPG Fixes] 🛡️ Пропущен сломанный шрифт: ${url}`);
                        this._states[family] = "loaded"; // Обманываем движок MZ
                    });
            };
            window.FontManager._fontPatchActive = true;
            console.log('[RPG Fixes] 🛡️ Защита от вечной загрузки шрифтов (MZ) активирована');
        }

    }, 5); // Часто — чтобы успеть до первого использования этих функций при загрузке игры
    // ...но только пока игра загружается. Раньше проверка крутилась 200 раз в секунду
    // до самого закрытия вкладки и не давала процессору телефона отдыхать. Всё, что
    // она латает, появляется при загрузке ядра и плагинов — за первые секунды
    setTimeout(() => clearInterval(saveFixInterval), 15000);

    // ============================================================================
    // 🛡️ БРОНЯ ОТ КРИВЫХ ПЛАГИНОВ (ГЛОБАЛЬНЫЙ ПАТЧ JSON.parse - ТИХИЙ РЕЖИМ)
    // ============================================================================
    if (!window._jsonPatchActive) {
        const _origJSONParse = JSON.parse;
        JSON.parse = function(text, reviver) {
            try {
                return _origJSONParse.apply(this, arguments);
            } catch (e) {
                if (typeof text === 'string') {
                    const trimmed = text.trim();
                    
                    // 1. Пустая строка — возвращаем её же, без ошибки: у плагинов с пустыми
                    //    параметрами JSON.parse('') иначе ронял игру при загрузке
                    if (trimmed === '') {
                        return text; 
                    }
                    
                    // 2. Спасаем математические формулы (типа "816 / 1000")
                    if (/^[\d\s\.\/\*\+\-\(\)]+$/.test(trimmed) && trimmed.length > 0) {
                        try {
                            const result = eval(trimmed);
                            console.warn(`[RPG Fixes] 🛡️ Спасен JSON (формула): "${text}" -> ${result}`);
                            return result;
                        } catch (err) {}
                    }
                }
                throw e; // Если это реально сломанный объект, кидаем ошибку дальше
            }
        };
        window._jsonPatchActive = true;
        console.log('[RPG Fixes] 🛡️ Глобальная защита JSON.parse активирована (Тихий режим)');
    }

    initUltimateFixes();

})();
