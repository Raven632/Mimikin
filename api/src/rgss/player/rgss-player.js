// rgss-player.js — запуск игр RPG Maker XP, VX и VX Ace (RGSS) в браузере на нашем однопоточном ядре
// mkxp-z (libretro внутри RetroArch, собрано в Emscripten). Обычный ES-модуль без зависимостей.
//
// Зачем свой модуль, а не Nostalgist: Nostalgist делает лишние копии игры и RTP (на телефоне это сотни МБ),
// грузит ядро через blob: (строгий CSP это запрещает) и включает то, что нам не нужно (меню RetroArch,
// автозагрузку снимков, чтение stdin через prompt()).
//
// Файлы в памяти вкладки (MEMFS, старая файловая система Emscripten; IndexedDB, OPFS и воркеров нет):
//   /home/web_user/retroarch/userdata/retroarch.cfg     настройки RetroArch, пишем сами перед стартом
//   /home/web_user/retroarch/userdata/content/game/…    игра файлами по запросу (opts.lazy, lazyFs.js): узлы со своим
//                                                       read(), ядру — путь к Game.ini, оно монтирует его папку
//   /home/web_user/retroarch/userdata/content/<file>    или пакет игры (.mkxpz — zip без сжатия, Game.ini в корне):
//                                                       запасной путь, когда файлов по запросу нет
//   /home/web_user/retroarch/userdata/system/<path>     systemFiles: RTP в mkxp-z/RTP/<имя>.mkxpz,
//                                                       шрифты в mkxp-z/Fonts/ (движок монтирует их сам)
//   /home/web_user/retroarch/userdata/saves             папка сейвов RetroArch (SAVE_ROOT)
//
// Сейвы. RetroArch молча отбрасывает несуществующую savefile_directory и пишет в свою папку по умолчанию,
// а при sort_savefiles_enable ещё и добавляет имя ядра. Поэтому SAVE_ROOT создаём сами до старта, сортировку
// выключаем, и ядро получает ровно SAVE_ROOT. Движок пишет сейвы в
//     SAVE_ROOT/mkxp-z/Saves/<punycode(Title)>
// где Title — windowTitle из mkxp.json пакета, иначе Title из Game.ini (символы / \ * ? | и управляющие
// заменены как в core.cpp движка). Для чисто латинского Title это просто «Title-». Эту папку модуль
// вычисляет сам: из opts.saveTitle, если вызывающий знает Title заранее (сам положил windowTitle в mkxp.json пакета),
// иначе из пакета (только классический zip, без ZIP64). Кладёт туда начальные сейвы (opts.saves: { name, data, mtime? },
// mtime в мс — по нему игра ставит курсор «Загрузить» на последний сейв) и следит только за ней (файлы верхнего
// уровня, любые имена — какие из них слать на сервер, решает вызывающий). Движок подтверждает папку в журнале
// строкой «Mounted game save directory from "…"»: если она вдруг другая (необычная кодировка Title), модуль
// переносит начальные сейвы туда ещё до запуска скриптов игры и дальше следит за ней.
//
// Папки игры в папке сейвов. Запись игры движок ведёт только в папку сейвов (она смонтирована поверх папки игры), а файл,
// который уже лежит в игре, пишет туда под тем же путём. Папку для такого файла движок создаёт, только если файла ещё нет
// (filesystem.cpp, FileSystem::File): перезапись файла игры во вложенной папке («Extra/Flags.rvdata2») падает с
// «Permission denied @ rb_sysopen», а в корне игры — работает. Поэтому до старта повторяем в папке сейвов все папки
// игры пустыми: их знает оглавление файлов по запросу (с папками внутри архива Game.rgss3a и похожих) или каталог пакета
// (папок внутри архива в нём не видно). На сервер такие файлы не уходят:
// следим только за файлами верхнего уровня, и в папке игры на сервере ничего не меняется.
//
// Изменения сейвов: игра закрыла файл, открытый на запись, в папке сейвов — отдаём сразу (FS.close ядра обёрнут; читаем сейв
// после прохода цикла, а не внутри close: чтение само закрывает файл, и без защиты обёртка звала бы себя снова). Ещё —
// опрос раз в секунду (размер и время изменения: переименование и удаление close не ловит), файл отдаётся, когда он
// не менялся между двумя опросами, и сразу — при pagehide, уходе вкладки в фон (iOS часто убивает фоновую вкладку без
// pagehide), stop() и выходе из игры. Данные — копия из памяти ядра.
//
// Клавиши. RetroArch переводит клавиатуру в кнопки RetroPad, а mkxp-z — RetroPad в кнопки RGSS:
// A → C (да), B → B (нет/меню), X → A (бег), Y → X, L3 → Y, R3 → Z, L, R, R2 → SHIFT, L2 → CTRL, START → ALT.
// Клавиши RetroPad выбраны как у родных движков: да — C в XP и Z в VX/VX Ace, нет — X, бег — Z в XP
// и Shift в VX/VX Ace, X/Y/Z — A/S/D, L/R — Q/W. Сверху модуль добавляет Enter/Space = да,
// Escape/Backspace = нет, Shift = бег: сам RetroArch одной кнопке даёт только одну клавишу, а прямой путь
// клавиатуры в ядро без «game focus» не работает (проба: Enter не действовал). pressButton() и эти клавиши
// посылают ядру такие же события клавиатуры, как настоящие.
//
// Звук. Ядро (сборка 2, без Asyncify) играет звук драйвером RetroArch rwebaudio: кусками по 10 мс на частоте
// AudioContext, каждый кусок — свой AudioBufferSourceNode встык к предыдущему. Контекст драйвер создаёт уже после
// загрузки, вне нажатия, и iOS держит такой выключенным. Поэтому startRgss() создаёт контекст сразу, в том же
// нажатии (там же navigator.audioSession.type = 'playback'), а ядру на время сессии подставляет его вместо нового.
// Драйвер сам зовёт context.resume() на каждом куске и пока ждёт места в очереди, если контекст не «running»:
// так звук возвращается после «прерывания» iOS, но так же снялась бы и наша пауза — поэтому на паузе resume()
// этого контекста ничего не делает. После ухода в фон включаем звук и при следующем касании.
// Очередь звука — audio_latency (AUDIO_LATENCY_MS; сборка без OpenAL по умолчанию взяла бы 64 мс). Пока ядро
// успевает за 60 кадрами/с, очередь почти полна: места нет — цикл ядра ждёт на setTimeout вместо
// requestAnimationFrame («fake block»). Такие проходы картинку не рисуют, поэтому stats().frames их не считает
// (их число — audioWaits). Кадров меньше 60/с — очередь пустеет, и в звуке будут дыры при любой задержке.
//
// Остановка. Ядро собрано с выходом из рантайма (noExitRuntime = false): после pauseMainLoop() в stop() следующий
// проход цикла видит «цикл остановлен», снимает удержание рантайма и зовёт exit(), а тот гоняет atexit и деструкторы
// C++ всего ядра поверх живого состояния — «Out of bounds memory access» сразу после «Выйти» (06.12: на сборке 1
// из обёртки Asyncify, на сборке 2 — в ___funcs_on_exit). Поэтому ядру даём noExitRuntime: true; свой выход игры идёт
// через emscripten_force_exit, он этот флаг снимает и работает как раньше.
//
// Память. Файлы по запросу держат в памяти страницы только прочитанные куски с потолком (lazyFs.js). Пакет (запасной путь)
// и системные файлы скачиваются в один буфер по Content-Length и отдаются в MEMFS без копии (canOwn), wasm
// компилируется потоком, не оседая в памяти JS. Полностью память ядра освобождается только перезагрузкой
// страницы (или рамки): после stop() её стоит перезагрузить.
//
// Темп цикла (opts.pacing; проба 07.12 на iPhone, 2 сессии на одной игре). Ядро выдаёт звук ровно 1/60 с на проход цикла,
// сколько бы времени проход ни занял. Долгий кадр (меню, смена сцены, загрузка карты) съедает запас очереди звука;
// при 'screen' потерянный запас возвращает только регулятор RetroArch (±0,5 %), то есть секундами, и следующая заминка
// снова рвёт звук. При 'audio' (по умолчанию) после кадра, если в очереди меньше цели, обёртка тут же делает лишние
// проходы цикла (до CATCHUP_MAX за кадр экрана и в пределах CATCHUP_BUDGET_MS): игру ядро в таком проходе не двигает
// (кадр игры идёт по реальному времени), а звука даёт ещё 1/60 с. На телефоне мелкий треск в обычной игре почти исчез
// (1 дыра за 25 с против 16 за 17 с); дыру после долгого кадра темп сокращает лишь на 10–50 %, звук идёт на ~45 мс позже.
// Проход до заполнения очереди не доводим: иначе ядро уйдёт в ожидание на setTimeout и у цикла станет две цепочки.
// Лишние проходы только по цепочке MainLoop_runner (имя функции Emscripten; тест сверяет его с ядром): не нашли —
// темп остаётся прежним ('screen'). Переключателя в интерфейсе нет: 'screen' — только opts.pacing для пробы.
//
// Сеть. В сборке 2 сети RetroArch нет (HAVE_NETWORKING=0). Сетевые ключи retroarch.cfg ниже всё равно
// выключены — на случай другой сборки, — и странице с ядром стоит держать CSP connect-src 'self'.
//
// Сборка 3 (JSPI, opts.core.jspi; набор tools/rgss-core-kit, kit/jspi). Та же сборка 2, но чтение файла игры, которого ещё
// нет у страницы, ждёт его без остановки страницы: стек ядра стоит (WebAssembly.Suspending), а вкладка рисует, ловит нажатия
// и показывает «Жду файл…» (логика ожидания — в lazyFs.js). Отличия обёртки только здесь:
//   - callMain асинхронный: main тоже может ждать файл. Ждём его конца; запись слушателей ядра снимаем после (main мог
//     повесить их после ожидания);
//   - пока кадр стоит (Module.LZ.busy), новый не начинается (это делает само ядро), лишних проходов темпа «По звуку» нет, а
//     нажатия (клавиши и pressButton) копим и отдаём, когда кадр кончился: обработчики RetroArch вошли бы в ядро посреди кадра;
//   - на паузе пришедшие байты ядру не отдаём до её снятия (Module.lazyGate): игра не сделает шаг, пока скрыта; после
//     остановки не отдаём вовсе — стоявший кадр не доигрывается;
//   - сбой ядра посреди кадра приходит отклонённым Promise; ядро отдаёт его в onAbort, а не необработанным исключением.
// Сейвы, обёртка FS.close, узлы MEMFS и noExitRuntime — как в сборке 2.

const USERDATA = '/home/web_user/retroarch/userdata';
const CONFIG_PATH = USERDATA + '/retroarch.cfg';
const CONTENT_DIR = USERDATA + '/content';
const SYSTEM_DIR = USERDATA + '/system';
const SAVE_ROOT = USERDATA + '/saves';
const STATE_DIR = USERDATA + '/states';

const POLL_MS = 1000;
const MIN_PRESS_MS = 70;
// Окно сообщения объясняет выход, только если было перед самым выходом: игра могла показать его давно (подсказку,
// предупреждение) и потом выйти обычным путём — такой выход не ошибка
const MSGBOX_EXIT_MS = 2000;
// Очередь звука, мс (см. шапку «Звук»). Замер 06.12: 64 мс под нагрузкой рвали звук, 160 не лучше 128 — только звук позже
const AUDIO_LATENCY_MS = 128;
// Темп цикла (см. шапку «Темп цикла»): цель очереди — audio_latency минус CATCHUP_HEADROOM_MS; проход не делаем, если
// после него очередь подошла бы к пределу ближе SAFETY_MS (иначе ядро уйдёт в ожидание)
const PACING = 'audio';
const CATCHUP_HEADROOM_MS = 40;
const CATCHUP_SAFETY_MS = 12;
const CATCHUP_MAX = 4;
// Сколько может длиться колбэк кадра вместе с лишними проходами: обычно 10 мс (кадр не должен стать долгим), а когда
// звука в очереди меньше CATCHUP_LOW_MS — до 14 мс: дыра в звуке заметнее, чем кадр чуть позже. Лишний проход обычно
// стоит доли мс; если он дольше CATCHUP_PASS_MAX_MS, ядро считало в нём кадр игры (устройство не успевает за 60
// кадрами), и CATCHUP_COOLDOWN кадров экрана лишних проходов нет: иначе они отнимают время у показа
const CATCHUP_BUDGET_MS = 10;
const CATCHUP_LOW_MS = 40;
const CATCHUP_BUDGET_LOW_MS = 14;
const CATCHUP_PASS_MAX_MS = 5;
const CATCHUP_COOLDOWN = 30;
const FRAME_AUDIO_MS = 1000 / 60;

// Какое ядро брать (config страницы от сервера, routes/rgssPlay.js): сборка 3 (JSPI) — если сервер её дал и браузер умеет JSPI
// (WebAssembly.Suspending и promising: Chrome 137+, Safari 27+, Firefox 153+), иначе сборка 2 с синхронными промахами.
// noJspi — сборка 3 на этом устройстве уже не поднялась (страница помнит это сама). null — ядра нет вовсе
export function chooseCore(config, { noJspi = false } = {}, wa = globalThis.WebAssembly) {
  const j = config && config.coreJspi;
  const can = !!wa && typeof wa.Suspending === 'function' && typeof wa.promising === 'function';
  if (j && j.js && j.wasm && can && !noJspi) return { js: j.js, wasm: j.wasm, bytes: Number(j.bytes) || 0, jspi: true };
  const c = config && config.core;
  return c && c.js && c.wasm ? { js: c.js, wasm: c.wasm, bytes: Number(c.bytes) || 0, jspi: false } : null;
}
// Сбой, который бывает только у сборки 3: стек не смог остановиться (кадр JS между promising и Suspending, вызов не из
// promising). По нему страница больше не берёт сборку 3 на этом устройстве
export const JSPI_FAILURE = /SuspendError|suspend JS frames|JavaScript frames|WebAssembly\.(?:Suspending|promising)/i;
// Сбой фазы 'core' (startRgss): net — файл ядра не дошёл (обрыв, тайм-аут, ответ сервера, скрипт ядра не загрузился); без него —
// ядро пришло целиком, но не собралось или не поднялось в этом браузере. Отказ от сборки 3 устройство запоминает только во втором
// случае: один обрыв на плохой связи не должен навсегда оставить человека на сборке 2, ради которой сборка 3 и сделана
export const jspiRefusable = (e) => !!(e && e.phase === 'core' && !e.net);
const asNet = (e) => Object.assign(e instanceof Error ? e : new Error(String(e)), { net: true });
// Ядро не собралось или не разобралось браузером (старый браузер без нужных возможностей) — это не связь, даже если файл пришёл не весь
const isBuildError = (e) => e instanceof SyntaxError || (typeof WebAssembly !== 'undefined' && (e instanceof WebAssembly.CompileError || e instanceof WebAssembly.LinkError));

// Решение «делать ли ещё один лишний проход» (чистая, чтобы тест ловил сломанные пределы): q — звука в очереди, мс
// (null — неизвестно), lat — audio_latency, elapsed — сколько уже длится колбэк кадра, мс
export function catchUpAllowed(q, lat, elapsed) {
  if (q === null) return false;
  if (elapsed > (q < CATCHUP_LOW_MS ? CATCHUP_BUDGET_LOW_MS : CATCHUP_BUDGET_MS)) return false;
  return q < lat - CATCHUP_HEADROOM_MS && q + FRAME_AUDIO_MS <= lat - CATCHUP_SAFETY_MS;
}

// Клавиши RetroArch (имена из его конфигурации) → коды DOM (KeyboardEvent.code) для наших событий
const DOM_CODE = {
  up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight',
  z: 'KeyZ', x: 'KeyX', c: 'KeyC', a: 'KeyA', s: 'KeyS', d: 'KeyD', q: 'KeyQ', w: 'KeyW',
  shift: 'ShiftLeft', rshift: 'ShiftRight', ctrl: 'ControlLeft', alt: 'AltLeft',
};
const DOM_KEY = {
  ArrowUp: ['ArrowUp', 38], ArrowDown: ['ArrowDown', 40], ArrowLeft: ['ArrowLeft', 37], ArrowRight: ['ArrowRight', 39],
  KeyZ: ['z', 90], KeyX: ['x', 88], KeyC: ['c', 67], ShiftLeft: ['Shift', 16],
};

function retroPadKeys(xp) {
  return {
    ok: xp ? 'c' : 'z',
    cancel: 'x',
    dash: xp ? 'z' : 'shift',
  };
}

// retroarch.cfg: только то, что нужно, остальное выключено. Неизвестные ключи RetroArch просто пропускает.
// Экспорт — для теста: обязательные строки (меню, сеть, горячие клавиши) сверяются с ним
export function retroarchConfig(xp, audioLatencyMs = AUDIO_LATENCY_MS) {
  const pad = retroPadKeys(xp);
  const cfg = {
    // Звук (см. шапку): драйвер и очередь явно
    audio_driver: 'rwebaudio',
    audio_latency: audioLatencyMs,
    audio_sync: true,
    // Без снов в цикле: в сборке без Asyncify retro_sleep — активное ожидание главного потока
    video_swap_interval: 1,
    video_frame_delay: 0,
    video_frame_delay_auto: false,
    vrr_runloop_enable: false,
    // Пути. Сортировка по ядру выключена, иначе к SAVE_ROOT добавится «/mkxp-z» (см. шапку)
    savefile_directory: SAVE_ROOT,
    savestate_directory: STATE_DIR,
    system_directory: SYSTEM_DIR,
    sort_savefiles_enable: false,
    sort_savestates_enable: false,
    sort_savefiles_by_content_enable: false,
    sort_savestates_by_content_enable: false,
    // Снимки состояния и SRAM RetroArch не нужны: игра пишет свои обычные сейвы
    savestate_auto_load: false,
    savestate_auto_save: false,
    savestate_auto_index: false,
    autosave_interval: 0,
    block_sram_overwrite: false,
    rewind_enable: false,
    // Меню RetroArch и его горячие клавиши выключены: игроку они не нужны, а через меню открывается сеть
    input_menu_toggle: 'nul',
    input_menu_toggle_gamepad_combo: 0,
    input_quit_gamepad_combo: 0,
    input_exit_emulator: 'nul',
    input_close_content: 'nul',
    input_enable_hotkey: 'nul',
    quit_press_twice: false,
    pause_nonactive: false,
    menu_pause_libretro: false,
    // Сеть: сетевые команды, stdin (иначе Emscripten спрашивает его через prompt()), сетевая игра, облако,
    // достижения, обновления, ИИ-сервис, Discord — всё выключено
    network_cmd_enable: false,
    stdin_cmd_enable: false,
    network_remote_enable: false,
    netplay_nat_traversal: false,
    netplay_public_announce: false,
    netplay_use_mitm_server: false,
    netplay_start_as_spectator: false,
    cloud_sync_enable: false,
    cheevos_enable: false,
    cheevos_hardcore_mode_enable: false,
    ai_service_enable: false,
    discord_allow: false,
    menu_show_online_updater: false,
    menu_show_core_updater: false,
    network_on_demand_thumbnails: false,
    core_updater_auto_extract_archive: false,
    bundle_assets_extract_enable: false,
    // Ничего не сохранять за собой: настройки, переназначения, историю
    config_save_on_exit: false,
    remap_save_on_exit: false,
    auto_overrides_enable: false,
    auto_remaps_enable: false,
    game_specific_options: false,
    history_list_enable: false,
    content_runtime_log: false,
    // Экран: без надписей RetroArch поверх игры, без шейдеров
    video_vsync: true,
    video_font_enable: false,
    menu_enable_widgets: false,
    fps_show: false,
    video_shader_enable: false,
    // Журнал уровня INFO: по нему видны папка сейвов, окна сообщений и выход игры
    log_verbosity: true,
    frontend_log_level: 1,
    libretro_log_level: 1,
    // Кнопки RetroPad → клавиши (см. шапку)
    input_player1_a: pad.ok,
    input_player1_b: pad.cancel,
    input_player1_x: pad.dash,
    input_player1_y: 'a',
    input_player1_l3: 's',
    input_player1_r3: 'd',
    input_player1_l: 'q',
    input_player1_r: 'w',
    input_player1_l2: 'ctrl',
    input_player1_r2: 'rshift',
    input_player1_start: 'alt',
    input_player1_select: 'nul',
    input_player1_up: 'up',
    input_player1_down: 'down',
    input_player1_left: 'left',
    input_player1_right: 'right',
    input_player1_analog_dpad_mode: 1,
  };
  // Горячие клавиши RetroArch по умолчанию (пробел, Esc, F1–F12, буквы) — все в «nul», чтобы клавиши
  // игры не включали ускорение, паузу, снимки и т. п.
  for (const k of [
    'audio_mute', 'cheat_index_minus', 'cheat_index_plus', 'cheat_toggle', 'desktop_menu_toggle', 'fps_toggle',
    'frame_advance', 'game_focus_toggle', 'grab_mouse_toggle', 'hold_fast_forward', 'hold_slowmotion', 'load_state',
    'netplay_game_watch', 'netplay_player_chat', 'netplay_host_toggle', 'netplay_ping_toggle', 'pause_toggle',
    'reset', 'rewind', 'save_state', 'screenshot', 'shader_next', 'shader_prev', 'shader_toggle',
    'state_slot_decrease', 'state_slot_increase', 'toggle_fast_forward', 'toggle_slowmotion', 'toggle_fullscreen',
    'volume_down', 'volume_up', 'ai_service', 'osk_toggle', 'overlay_next', 'disk_eject_toggle', 'disk_next',
    'disk_prev', 'disk_index_minus', 'disk_index_plus', 'recording_toggle', 'streaming_toggle', 'runahead_toggle',
    'preempt_toggle', 'send_debug_info', 'toggle_statistics', 'toggle_vrr_runloop', 'record_replay',
    'play_replay', 'halt_replay', 'replay_slot_increase', 'replay_slot_decrease', 'save_state_slot_increase',
  ]) cfg['input_' + k] = 'nul';
  return Object.entries(cfg)
    .map(([k, v]) => `${k} = "${v}"`)
    .join('\n') + '\n';
}

// --- пакет игры: Title и версия RGSS из Game.ini внутри zip (без распаковки, пакет хранится без сжатия) ---

// Папки игры в пакете (пути от корня игры): у файла — его папка, у записи пустой папки («Empty/») — она сама
export function zipDirs(bytes) {
  const out = new Set();
  for (const e of zipEntries(bytes)) {
    const name = e.name.replace(/\\/g, '/');
    const slash = name.lastIndexOf('/');
    if (slash > 0) out.add(name.slice(0, slash));
  }
  return [...out];
}

function zipEntries(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const len = bytes.byteLength;
  // Конец центрального каталога ищем с конца (после него может быть комментарий до 64 КБ)
  let eocd = -1;
  for (let i = len - 22; i >= Math.max(0, len - 22 - 65535); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return [];
  let count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  // ZIP64 (так сервер собирает пакет всегда): число записей и начало каталога — в записи ZIP64, на неё указывает
  // локатор прямо перед концом каталога. Размеры и смещения записей тогда тоже в ZIP64, и zipRead их не читает — нам
  // от такого пакета нужны только имена (папки игры, см. шапку)
  if ((count === 0xffff || p === 0xffffffff) && eocd >= 20 && dv.getUint32(eocd - 20, true) === 0x07064b50) {
    const rec = Number(dv.getBigUint64(eocd - 12, true));
    if (rec + 56 <= len && dv.getUint32(rec, true) === 0x06064b50) {
      count = Number(dv.getBigUint64(rec + 32, true));
      p = Number(dv.getBigUint64(rec + 48, true));
    }
  }
  const out = [];
  const dec = new TextDecoder('utf-8');
  for (let n = 0; n < count && p + 46 <= len; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true);
    const size = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    out.push({ name, method, size, local });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

function zipRead(bytes, entry) {
  // Читаем только файлы без сжатия: так собраны наши пакеты; сжатый Game.ini — не беда, папку
  // сейвов тогда подтвердит журнал движка
  if (entry.method !== 0) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const p = entry.local;
  if (p + 30 > bytes.byteLength || dv.getUint32(p, true) !== 0x04034b50) return null;
  const start = p + 30 + dv.getUint16(p + 26, true) + dv.getUint16(p + 28, true);
  if (start + entry.size > bytes.byteLength) return null;
  return bytes.subarray(start, start + entry.size);
}

function decodeText(raw) {
  // Game.ini старых игр бывает в UTF-8, Shift-JIS (японские) или cp1252 — как и угадывает движок
  for (const enc of ['utf-8', 'shift_jis', 'windows-1252']) {
    try { return new TextDecoder(enc, { fatal: true }).decode(raw); } catch { /* следующая кодировка */ }
  }
  return new TextDecoder('windows-1252').decode(raw);
}

function readGameInfo(bytes) {
  const info = { title: null, engine: null };
  let entries;
  try { entries = zipEntries(bytes); } catch { return info; }
  const root = (name) => entries.find((e) => e.name.toLowerCase() === name);
  const ini = root('game.ini');
  const iniRaw = ini && zipRead(bytes, ini);
  if (iniRaw) {
    let section = '';
    const game = {};
    for (const line of decodeText(iniRaw).replace(/^﻿/, '').split(/\r?\n/)) {
      const t = line.trim();
      const sec = /^\[(.*)\]$/.exec(t);
      if (sec) { section = sec[1].trim().toLowerCase(); continue; }
      const eq = t.indexOf('=');
      if (section === 'game' && eq > 0) game[t.slice(0, eq).trim().toLowerCase()] = t.slice(eq + 1).trim();
    }
    info.title = game.title || null;
    // Версия движка — как в mkxp-z: по Library (RGSS1xx/2xx/3xx), иначе по расширению скриптов
    const lib = /RGSS([123])/i.exec(game.library || '');
    const scripts = (game.scripts || '').toLowerCase();
    const v = lib ? Number(lib[1]) : scripts.endsWith('.rvdata2') ? 3 : scripts.endsWith('.rvdata') ? 2 : 1;
    info.engine = v === 1 ? 'xp' : v === 2 ? 'vx' : 'vxace';
  }
  const json = root('mkxp.json');
  const jsonRaw = json && zipRead(bytes, json);
  if (jsonRaw) {
    // mkxp.json — JSON5 с комментариями; нужен только windowTitle, он главнее Title из Game.ini
    const m = /"windowTitle"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(decodeText(jsonRaw));
    if (m) { try { const t = JSON.parse('"' + m[1] + '"'); if (t) info.title = t; } catch { /* оставим Game.ini */ } }
  }
  return info;
}

// Punycode (RFC 3492), как punycode_encode в движке без флагов регистра
function punycode(cps) {
  const base = 36, tMin = 1, tMax = 26, skew = 38, damp = 700;
  const out = [];
  for (const c of cps) if (c < 0x80) out.push(String.fromCharCode(c));
  const b = out.length;
  let h = b, n = 128, delta = 0, bias = 72;
  if (b > 0) out.push('-');
  const digit = (d) => String.fromCharCode(d + 22 + 75 * (d < 26));
  const adapt = (d, num, first) => {
    d = first ? Math.floor(d / damp) : d >> 1;
    d += Math.floor(d / num);
    let k = 0;
    while (d > ((base - tMin) * tMax) >> 1) { d = Math.floor(d / (base - tMin)); k += base; }
    return k + Math.floor(((base - tMin + 1) * d) / (d + skew));
  };
  while (h < cps.length) {
    let m = Infinity;
    for (const c of cps) if (c >= n && c < m) m = c;
    delta += (m - n) * (h + 1);
    n = m;
    for (const c of cps) {
      if (c < n) delta++;
      if (c === n) {
        let q = delta;
        for (let k = base; ; k += base) {
          const t = k <= bias ? tMin : k >= bias + tMax ? tMax : k - bias;
          if (q < t) break;
          out.push(digit(t + ((q - t) % (base - t))));
          q = Math.floor((q - t) / (base - t));
        }
        out.push(digit(q));
        bias = adapt(delta, h + 1, h === b);
        delta = 0;
        h++;
      }
    }
    delta++;
    n++;
  }
  return out.join('');
}

function saveFolderName(title) {
  const cps = Array.from(title || 'mkxp-z', (ch) => {
    const c = ch.codePointAt(0);
    if (c < 32 || '/\\*?|'.includes(ch)) return 95; // _
    return { '"': 39, ':': 59, '<': 40, '>': 41 }[ch] ?? c;
  });
  return punycode(cps);
}

// --- загрузка с прогрессом: один буфер по Content-Length, без склейки кусков ---

// В тексте ошибки — только имя файла: адрес игры несёт ключ доступа (/g/<ключ>/…), а текст уходит в журнал ошибок, рамке
// и в «Скопировать отчёт». «HTTP 429|503» в тексте оставляем: по нему страница повторяет запуск
const nameOf = (url) => String(url).split(/[?#]/)[0].split('/').pop() || 'file';
export async function httpFail(url, res) {
  const e = new Error(`${nameOf(url)}: HTTP ${res.status}`);
  // Отказ сервера с причиной (413 rgss-too-big и числа) — странице, чтобы сказать человеку словами
  if (res.status === 413) {
    const j = await res.json().catch(() => null);
    if (j && j.reason) Object.assign(e, { reason: j.reason, params: j.params || null });
  }
  return e;
}

async function fetchBytes(url, phase, progress, signal) {
  const res = await fetch(url, { credentials: 'same-origin', signal });
  if (!res.ok) throw await httpFail(url, res);
  const total = Number(res.headers.get('Content-Length')) || 0;
  progress(phase, 0, total);
  if (!res.body) {
    const all = new Uint8Array(await res.arrayBuffer());
    progress(phase, all.length, total || all.length, true);
    return all;
  }
  const reader = res.body.getReader();
  let buf = total ? new Uint8Array(total) : null;
  let chunks = null;
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (buf && loaded + value.length <= buf.length) buf.set(value, loaded);
    else {
      // Размер разошёлся с Content-Length (сжатие по дороге) — дальше копим куски и склеим один раз
      if (!chunks) { chunks = buf ? [buf.subarray(0, loaded)] : []; buf = null; }
      chunks.push(value);
    }
    loaded += value.length;
    progress(phase, loaded, total);
  }
  if (chunks) {
    buf = new Uint8Array(loaded);
    let o = 0;
    for (const c of chunks) { buf.set(c, o); o += c.length; }
    chunks = null;
  } else if (!buf) buf = new Uint8Array(0);
  else if (loaded < buf.length) buf = buf.subarray(0, loaded);
  progress(phase, loaded, total || loaded, true);
  return buf;
}

// Игра для ядра: файлы по запросу (opts.lazy — оглавление и стартовый набор) или пакет целиком (opts.game.url) → { lazy, bytes }.
// Отказ lazy с fallback (оглавление или стартовый набор недоступны) — пакет. Но у пакета свой предел размера (500 МБ против
// 8 ГБ у файлов по запросу): большая игра получила бы 413 «игра больше 500 МБ» — неправду, «Играть» её пустил. Тогда наверх
// уходит отказ lazy: какой файл не дошёл (lost), и страница говорит это человеку
export async function loadGame(opts, progress, signal, log = () => {}) {
  const lazy = opts.lazy || null;
  if (!lazy) return { lazy: null, bytes: await fetchBytes(opts.game.url, 'game', progress, signal) };
  try {
    await lazy.prepare(progress, signal);
    return { lazy, bytes: null };
  } catch (e) {
    if (!e || !e.fallback || !opts.game?.url || signal?.aborted) throw e;
    log(`[rgss-player] files on demand unavailable (${e.message}), using the package`);
    try { lazy.stop(); } catch { /* уже */ }
    try {
      return { lazy: null, bytes: await fetchBytes(opts.game.url, 'game', progress, signal) };
    } catch (pe) {
      throw pe && pe.reason === 'rgss-too-big' ? e : pe;
    }
  }
}

function safeRelPath(p) {
  const parts = String(p).split('/');
  if (!p || p.startsWith('/') || parts.some((s) => !s || s === '.' || s === '..' || s.includes('\\'))) {
    throw new Error('bad system file path: ' + p);
  }
  return parts.join('/');
}

function safeFileName(n) {
  if (!n || /[\/\\]/.test(n) || n === '.' || n === '..') throw new Error('bad file name: ' + n);
  return n;
}

// --- звук: один AudioContext, созданный в нажатии, отдаём ядру вместо нового ---

function unlockAudio() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  // iOS 17+: звук игры идёт и при выключенном звонке (как у видео), а не как «звук интерфейса»
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* нет такого API */ }
  let ctx;
  try { ctx = new AC(); } catch { return null; }
  // Короткая тишина в том же нажатии окончательно «разрешает» звук в старых iOS
  try {
    const src = ctx.createBufferSource();
    src.buffer = ctx.createBuffer(1, 1, 22050);
    src.connect(ctx.destination);
    src.start(0);
  } catch { /* не страшно */ }
  try { ctx.resume().catch(() => {}); } catch { /* старый Safari */ }
  return ctx;
}

/**
 * Запуск игры. Вызывать прямо в обработчике нажатия (до любого await), иначе iOS не включит звук.
 * opts.saves может быть и Promise массива: тогда сейвы скачиваются параллельно с ядром.
 * Дополнительно (не обязательно): opts.onFirstPicture(ms) — первый не чёрный кадр, opts.signal — отмена загрузки,
 * opts.saveTitle — Title, по которому движок назовёт папку сейвов (windowTitle из mkxp.json пакета), opts.engine —
 * 'xp' | 'vx' | 'vxace'. Если известны оба, пакет модуль не разбирает вовсе. opts.audioLatencyMs — очередь звука
 * вместо AUDIO_LATENCY_MS (для проб).
 * opts.lazy — игра файлами по запросу (lazyFs.js: prepare, mount, stop): тогда opts.game — запасной пакет, его модуль берёт,
 * только если lazy.prepare отказал с fallback (оглавление или стартовый набор недоступны). session.files — что сработало.
 * opts.core — { js, wasm, jspi } (chooseCore): jspi — ядро сборки 3 (см. шапку). Ошибка до запуска ядра (скачать,
 * скомпилировать, поднять) приходит с e.phase === 'core': страница может взять другое ядро.
 */
export async function startRgss(opts) {
  const t0 = performance.now();
  const audio = unlockAudio(); // строго первым делом: мы ещё внутри нажатия
  const canvas = opts.canvas;
  const jspi = !!opts.core.jspi;
  const pacing = opts.pacing === 'screen' ? 'screen' : PACING;
  const lat = Number.isInteger(opts.audioLatencyMs) && opts.audioLatencyMs >= 16 && opts.audioLatencyMs <= 512 ? opts.audioLatencyMs : AUDIO_LATENCY_MS;
  const progress = (phase, loaded, total) => {
    try { opts.onProgress?.({ phase, loaded, total }); } catch (e) { console.error(e); }
  };
  const log = (line) => {
    try { opts.onLog?.(line); } catch (e) { console.error(e); }
  };

  let Module = null;
  let FS = null;
  let stopped = false;
  let exited = false;
  let watchDir = null;
  let pollTimer = 0;
  let frames = 0;
  let audioWaits = 0; // проходы цикла ядра из setTimeout: ждал места в очереди звука, не рисовал (см. шапку «Звук»)
  let inFrame = false; // идёт колбэк requestAnimationFrame
  let extraPass = false; // идёт лишний проход темпа 'audio' (см. шапку «Темп цикла»)
  let extraPasses = 0;
  let audioEnd = null; // время контекста, когда доиграет последний поставленный кусок звука
  let firstFrameMs = null;
  let firstPictureMs = null;
  let lastMsgbox = null; // { text, at } — последнее окно сообщения игры
  const lastErrors = [];
  const exceptionLines = [];
  const known = new Map(); // имя сейва → {sig, sent, prev}
  const own = []; // наши слушатели: [target, type, fn, options]
  const recorded = []; // слушатели, которые ядро повесило на window/document/canvas при старте
  const synthetic = new WeakSet();
  const held = new Map(); // код клавиши → сколько источников её держат
  const pressedAt = new Map(); // код клавиши → когда pressButton нажал её последний раз
  let initialSaves = [];
  let gameDirs = []; // папки игры — повторяем в папке сейвов (см. шапку)
  let xp = opts.engine === 'xp';
  let codes = null;
  let paused = false;
  // Сборка 3: ядро ждёт файл (кадр или main стоит). Нажатия в это время — в очередь (см. шапку «Сборка 3»)
  const coreWaiting = () => jspi && !!(Module && Module.LZ && Module.LZ.busy);
  let keyQueue = [];
  // Ожидания ядра, которым пауза не даёт байты (Module.lazyGate): отпускаем при снятии паузы. После stop() ядро не продолжаем
  // вовсе: стоявший стек так и остаётся стоять и уходит в мусор вместе с ядром (иначе остановленная игра доиграла бы кадр
  // с ошибкой чтения)
  let gateWaiters = [];
  const openGate = () => {
    const list = gateWaiters;
    gateWaiters = [];
    for (const r of list) r();
  };

  const listen = (target, type, fn, options) => {
    target.addEventListener(type, fn, options);
    own.push([target, type, fn, options]);
  };

  // --- сейвы ---
  const sigOf = (st) => st.size + ':' + +st.mtime;
  const listSaves = () => {
    const out = new Map();
    if (!FS || !watchDir) return out;
    let names = [];
    try { names = FS.readdir(watchDir); } catch { return out; }
    for (const name of names) {
      if (name === '.' || name === '..') continue;
      try {
        const st = FS.stat(watchDir + '/' + name);
        if (FS.isFile(st.mode)) out.set(name, sigOf(st));
      } catch { /* файл исчез между readdir и stat */ }
    }
    return out;
  };
  const baseline = () => {
    known.clear();
    for (const [name, sig] of listSaves()) known.set(name, { sig, sent: sig, prev: sig });
  };
  const collect = (force) => {
    const now = listSaves();
    const changed = [];
    for (const [name, sig] of now) {
      const k = known.get(name) || { sig: null, sent: null, prev: null };
      k.prev = k.sig;
      k.sig = sig;
      known.set(name, k);
      // Отдаём, когда файл не менялся с прошлого опроса (игра его дописала), или сразу при force
      if (sig !== k.sent && (force || k.prev === sig)) {
        let data = null;
        try { data = FS.readFile(watchDir + '/' + name); } catch { continue; } // readFile отдаёт копию
        k.sent = sig;
        changed.push({ name, data });
      }
    }
    for (const [name, k] of known) {
      if (!now.has(name)) {
        known.delete(name);
        if (k.sent !== null) changed.push({ name, data: null });
      }
    }
    if (changed.length) {
      try { opts.onSavesChanged?.(changed); } catch (e) { console.error(e); }
    }
  };
  const flushSaves = () => { if (FS && watchDir) collect(true); };
  // Сейв закрыт после записи — отдать сразу, после прохода цикла (см. шапку «Изменения сейвов»). savingNow — защита от
  // повторного входа: наше же чтение и раскладка начальных сейвов тоже закрывают файлы
  let saveQueued = false;
  let savingNow = false;
  const saveSoon = () => {
    if (saveQueued || savingNow) return;
    saveQueued = true;
    queueMicrotask(() => {
      saveQueued = false;
      if (stopped || exited) return;
      savingNow = true;
      try { flushSaves(); } finally { savingNow = false; }
    });
  };
  const hookClose = () => {
    const close = FS.close;
    FS.close = function closeAndSave(stream) {
      const out = close.apply(this, arguments);
      try {
        const writing = stream && (typeof stream.isWrite === 'boolean' ? stream.isWrite : (stream.flags & 3) !== 0);
        if (!savingNow && writing && watchDir && String(stream.path || '').startsWith(watchDir + '/')) saveSoon();
      } catch { /* сейв уйдёт опросом */ }
      return out;
    };
  };

  const placeSaves = (dir) => {
    savingNow = true;
    try { placeSavesNow(dir); } finally { savingNow = false; }
  };
  const placeSavesNow = (dir) => {
    FS.mkdirTree(dir);
    for (const s of initialSaves) {
      const file = dir + '/' + safeFileName(s.name);
      FS.writeFile(file, s.data);
      // Время сейва — как на сервере: без него у всех файлов одно время (сейчас), и курсор «Загрузить» встаёт на первый слот.
      // Сборка ядра от 06.12 отдаёт игре время файлов папки сейвов нулём (даже только что записанных) — заработает с правкой ядра
      const at = Number(s.mtime);
      if (at > 0) { try { FS.utime(file, at, at); } catch { /* время не главное */ } }
    }
    // Папки игры — после сейвов: сейв с именем папки важнее пустой папки
    for (const d of gameDirs) {
      try { FS.mkdirTree(dir + '/' + d); } catch { /* имя занято сейвом или не годится для папки */ }
    }
  };

  // --- выход игры ---
  // ending — причина из журнала движка («Game exited» / «Game threw an exception»): она точнее, чем
  // код выхода Emscripten, который приходит следом
  let ending = null;
  const finishExit = (fallback) => {
    if (exited || stopped) return;
    exited = true;
    flushSaves();
    try { opts.onExit?.(ending || fallback); } catch (e) { console.error(e); }
  };

  // Текст окна сообщения, если оно было не раньше MSGBOX_EXIT_MS до выхода, иначе null
  const boxNow = () => (lastMsgbox && performance.now() - lastMsgbox.at <= MSGBOX_EXIT_MS ? lastMsgbox.text : null);

  const onLine = (text) => {
    const line = String(text);
    log(line);
    const box = /\[mkxp-z msgbox\]\s?(.*)$/.exec(line);
    if (box) lastMsgbox = { text: box[1], at: performance.now() };
    // Текст исключения Ruby: первые строки — само сообщение, дальше стек вызовов
    if (line.includes('[mkxp-z exception]') && exceptionLines.length < 4) {
      exceptionLines.push(line.replace(/^.*\[mkxp-z exception\]\s?/, '').trim());
    }
    if (line.includes('[mkxp-z stderr]') && !/warning:/.test(line)) {
      lastErrors.push(line.replace(/^.*\[mkxp-z stderr\]\s?/, ''));
      if (lastErrors.length > 3) lastErrors.shift();
    }
    const mounted = /Mounted game save directory from "(.*)"/.exec(line);
    if (mounted && FS) {
      const real = mounted[1];
      if (real !== watchDir) {
        // Движок выбрал другую папку — переносим начальные сейвы туда, пока скрипты игры ещё не стартовали
        log(`[rgss-player] save folder from engine differs: ${real} (computed ${watchDir})`);
        try {
          placeSaves(real);
          for (const s of initialSaves) { try { FS.unlink(watchDir + '/' + s.name); } catch { /* не было */ } }
        } catch (e) { log('[rgss-player] cannot move saves: ' + e); }
        watchDir = real;
        baseline();
      }
      initialSaves = []; // больше не нужны: пусть память освободится
    }
    // Игра закончилась: сама (выход из меню) или с ошибкой Ruby. Текст окна сообщения — главное объяснение.
    if (/Game exited; terminating/.test(line)) {
      const box = boxNow();
      ending = { code: 0, message: box || 'Game exited', reason: box ? 'msgbox' : 'exited' };
      setTimeout(() => finishExit(ending), 0);
    } else if (/Game threw an exception; terminating/.test(line)) {
      const box = boxNow();
      ending = { code: 1, message: box || exceptionLines.slice(0, 2).join('\n') || lastErrors.join('\n') || 'Game threw an exception', reason: box ? 'msgbox' : 'exception' };
      setTimeout(() => finishExit(ending), 0);
    }
  };

  // --- кадры: счётчик и первый не чёрный кадр (по уменьшенной копии холста) ---
  let probe = null;
  const checkPicture = () => {
    try {
      if (!probe) {
        probe = document.createElement('canvas');
        probe.width = 16;
        probe.height = 12;
      }
      const g = probe.getContext('2d', { willReadFrequently: true });
      g.drawImage(canvas, 0, 0, 16, 12);
      const px = g.getImageData(0, 0, 16, 12).data;
      for (let i = 0; i < px.length; i += 4) {
        if (px[i] + px[i + 1] + px[i + 2] > 24) return true;
      }
    } catch { /* холст ещё без размера */ }
    return false;
  };
  const onFrame = () => {
    if (rafPatched && !inFrame) { audioWaits++; return; }
    if (extraPass) return; // лишний проход картинку не меняет
    frames++;
    if (firstFrameMs === null) firstFrameMs = Math.round(performance.now() - t0);
    // Пока картинки нет — проверяем каждый 10-й кадр; сразу после кадра буфер WebGL ещё цел
    if (firstPictureMs === null && frames % 10 === 0 && checkPicture()) {
      firstPictureMs = Math.round(performance.now() - t0);
      probe = null;
      try { opts.onFirstPicture?.(firstPictureMs); } catch (e) { console.error(e); }
    }
  };

  // --- ввод ---
  const sendKey = (code, down) => {
    if (coreWaiting()) { keyQueue.push([code, down]); return; }
    const [key, keyCode] = DOM_KEY[code] || [code, 0];
    const ev = new KeyboardEvent(down ? 'keydown' : 'keyup', { code, key, bubbles: true, cancelable: true });
    // keyCode в конструкторе задать нельзя, а Emscripten его читает
    Object.defineProperty(ev, 'keyCode', { get: () => keyCode });
    Object.defineProperty(ev, 'which', { get: () => keyCode });
    synthetic.add(ev);
    canvas.dispatchEvent(ev);
  };
  const hold = (code, down) => {
    const n = held.get(code) || 0;
    if (down) {
      held.set(code, n + 1);
      if (n === 0) sendKey(code, true);
    } else if (n > 0) {
      held.set(code, n - 1);
      if (n === 1) { held.delete(code); sendKey(code, false); }
    }
  };
  const releaseAll = () => {
    for (const code of [...held.keys()]) { held.set(code, 1); hold(code, false); }
  };
  const physical = (e) => {
    if (synthetic.has(e) || !codes) return;
    let name = null;
    if (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space') name = 'ok';
    else if (e.code === 'Escape' || e.code === 'Backspace') name = 'cancel';
    else if (xp && (e.code === 'ShiftLeft' || e.code === 'ShiftRight')) name = 'dash';
    // Ядро ждёт файл: любую клавишу — в очередь, ядру — после кадра. Свои (Enter и т. п.) идут ниже через hold → sendKey
    if (!name && coreWaiting() && e.code) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!(e.type === 'keydown' && e.repeat)) keyQueue.push([e.code, e.type === 'keydown']);
      return;
    }
    if (!name) return;
    // Своя клавиша вместо исходной: исходную ядру не показываем, чтобы не было двойных нажатий
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.type === 'keydown' && e.repeat) return;
    hold(codes[name], e.type === 'keydown');
  };

  const resumeAudio = () => {
    if (paused) return; // на паузе звук включит только pause(false)
    if (audio && audio.state !== 'running' && audio.state !== 'closed') audio.resume().catch(() => {});
  };

  // --- остановка ---
  // Пауза держит кадры сами, а не через Module.pauseMainLoop: тот снимает удержание рантайма, и без noExitRuntime
  // (см. шапку «Остановка») ядро «выходило». Цикл ядра просит каждый кадр через глобальный requestAnimationFrame: пока
  // пауза, вызовы копим и отдаём после неё. Проходы «fake block» идут через setTimeout и на паузе ещё крутятся, пока
  // в очереди звука не освободится место (до audio_latency мс), — рисовать и включать звук они не могут.
  // Заодно отмечаем, что проход цикла пришёл из rAF: только такие рисуют кадр (onFrame)
  const origRAF = window.requestAnimationFrame;
  const origCAF = window.cancelAnimationFrame;
  // Цикл ядра (MainLoop_runner Emscripten) просит следующий кадр в конце каждого прохода. Лишний проход тоже попросит:
  // пока запрос уже ждёт, второй не ставим — иначе у цикла станет две цепочки
  const isMain = (cb) => typeof cb === 'function' && cb.name === 'MainLoop_runner';
  let mainPending = 0;
  let inExtra = false;
  let scheduledInExtra = false;
  let cooldown = 0; // кадров экрана без лишних проходов (после дорогого прохода)
  // Лишний проход в экран не рисует: картинку этого кадра уже нарисовал обычный проход, повтор только занимает
  // видеокарту. Рисование ядра в свой FBO (кадр игры) не трогаем. Подмену ставим, когда увидели цикл ядра, и снимаем
  // в cleanup
  const glUndo = [];
  const patchGl = () => {
    if (glUndo.length) return;
    for (const C of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) {
      const P = C && C.prototype;
      if (!P || typeof P.bindFramebuffer !== 'function') continue;
      const bf = P.bindFramebuffer;
      P.bindFramebuffer = function (target, fb) { if (target !== 0x8CA8) this.__rgssOffscreen = !!fb; return bf.call(this, target, fb); };
      glUndo.push(() => { P.bindFramebuffer = bf; });
      for (const n of ['drawArrays', 'drawElements', 'clear']) {
        const f = P[n];
        if (typeof f !== 'function') continue;
        P[n] = function () { if (extraPass && !this.__rgssOffscreen) return undefined; return f.apply(this, arguments); };
        glUndo.push(() => { P[n] = f; });
      }
    }
  };
  const queueMs = () => (audio && audioEnd !== null ? Math.max(0, (audioEnd - audio.currentTime) * 1000) : null);
  const catchUp = (cb, t, frameStart) => {
    // Контекст стоит (до первого касания, прерывание iOS, фон): currentTime не идёт, очередь считалась бы неверно,
    // а лишние проходы гоняли бы ядро впустую. Ядро ждёт файл (сборка 3) — кадр стоит, проходы ему не помогут
    if (!audio || audio.state !== 'running' || coreWaiting()) return;
    if (cooldown > 0) { cooldown--; return; }
    for (let n = 0; n < CATCHUP_MAX; n++) {
      if (paused || stopped || exited || !mainPending || coreWaiting()) return;
      if (!catchUpAllowed(queueMs(), lat, performance.now() - frameStart)) return;
      inExtra = true; scheduledInExtra = false; inFrame = true; extraPass = true;
      const tp = performance.now();
      try { cb(t); } finally { inExtra = false; inFrame = false; extraPass = false; }
      extraPasses++;
      if (performance.now() - tp > CATCHUP_PASS_MAX_MS) cooldown = CATCHUP_COOLDOWN;
      if (!scheduledInExtra) {
        // Ядро всё же ушло в ожидание звука (setTimeout) и продолжит само: наш запрос rAF лишний, снимаем
        if (mainPending) { try { origCAF.call(window, mainPending); } catch { /* уже пришёл */ } mainPending = 0; }
        return;
      }
      if (cooldown > 0) return;
    }
  };
  const viaRAF = (cb) => (t) => {
    const main = isMain(cb);
    if (main) mainPending = 0;
    const frameStart = performance.now();
    inFrame = true;
    try { cb(t); } finally { inFrame = false; }
    if (main && pacing === 'audio') catchUp(cb, t, frameStart);
  };
  const requestFrame = (cb) => {
    if (isMain(cb)) {
      if (pacing === 'audio') patchGl();
      if (inExtra) scheduledInExtra = true;
      // Одну цепочку держим только при 'audio'; при 'screen' запросы идут как раньше, по одному на вызов ядра
      if (mainPending && pacing === 'audio') return mainPending;
      mainPending = origRAF.call(window, viaRAF(cb));
      return mainPending;
    }
    return origRAF.call(window, viaRAF(cb));
  };
  let heldFrames = [];
  let rafPatched = false;
  const restoreRAF = () => {
    if (!rafPatched) return;
    rafPatched = false;
    window.requestAnimationFrame = origRAF;
    heldFrames = [];
  };
  const origAC = window.AudioContext;
  const origWAC = window.webkitAudioContext;
  let audioPatched = false;
  const restoreAudio = () => {
    if (!audioPatched) return;
    audioPatched = false;
    if (origAC) window.AudioContext = origAC; else delete window.AudioContext;
    if (origWAC) window.webkitAudioContext = origWAC; else delete window.webkitAudioContext;
  };
  const cleanup = () => {
    clearInterval(pollTimer);
    keyQueue = [];
    gateWaiters = [];
    try { (session.lazy || opts.lazy)?.stop?.(); } catch { /* уже остановлен */ }
    releaseAll();
    try { Module?.pauseMainLoop?.(); } catch { /* ядро уже вышло */ }
    for (const [t, type, fn, o] of recorded.splice(0)) { try { t.removeEventListener(type, fn, o); } catch { /* пусть */ } }
    for (const [t, type, fn, o] of own.splice(0)) t.removeEventListener(type, fn, o);
    restoreAudio();
    restoreRAF();
    for (const u of glUndo.splice(0).reverse()) u();
    if (audio) {
      try { (origAC || origWAC).prototype.close.call(audio).catch(() => {}); } catch { /* уже закрыт */ }
    }
  };

  const session = {
    fs: null,
    files: null, // 'lazy' | 'package'
    lazy: null,
    pressButton(name, down) {
      if (!codes || stopped) return;
      const code = codes[name];
      if (!code) return;
      // Игра читает кнопки раз в кадр: нажатие короче пары кадров (быстрый тап) она может не увидеть,
      // поэтому отпускание откладываем до MIN_PRESS_MS после нажатия
      if (down) { pressedAt.set(code, performance.now()); hold(code, true); return; }
      const wait = MIN_PRESS_MS - (performance.now() - (pressedAt.get(code) || 0));
      if (wait > 0) setTimeout(() => { if (!stopped) hold(code, false); }, wait);
      else hold(code, false);
    },
    // Пауза («Скрыть», замок библиотеки): кадры и скрипты игры стоят, звук молчит. Зажатые клавиши отпускаем —
    // иначе после паузы герой шёл бы сам
    pause(on) {
      if (stopped || exited || !Module) return;
      paused = !!on;
      releaseAll();
      if (!paused) {
        openGate();
        const frames = heldFrames;
        heldFrames = [];
        for (const cb of frames) requestFrame(cb);
      }
      if (audio && audio.state !== 'closed') {
        try { (paused ? audio.suspend() : audio.resume()).catch(() => {}); } catch { /* старый Safari */ }
      }
    },
    async stop() {
      if (stopped) return;
      flushSaves();
      stopped = true;
      cleanup();
      Module = null;
      FS = null;
      session.fs = null;
      known.clear();
    },
    // Для страницы пробы и сторожа: сколько кадров прошло и когда появилась картинка
    stats: () => ({ frames, audioWaits, firstFrameMs, firstPictureMs, saveDir: watchDir, audio: audio ? audio.state : 'none', audioRate: audio ? audio.sampleRate : null, pacing, extraPasses, queueMs: (() => { const q = queueMs(); return q === null ? null : Math.round(q); })(), core: jspi ? 'jspi' : 'build 2', lz: jspi && Module && Module.LZ && Module.LZ.stats ? Module.LZ.stats() : null }),
  };

  try {
    // 1. Всё качаем параллельно: wasm компилируется потоком, игра, системные файлы и сейвы — в память
    const ctl = new AbortController();
    if (opts.signal) opts.signal.addEventListener('abort', () => ctl.abort(), { once: true });
    const sysTotals = new Map();
    const sysProgress = (phase, loaded, total, url) => {
      sysTotals.set(url, [loaded, total]);
      let l = 0, t = 0;
      for (const [a, b] of sysTotals.values()) { l += a; t += b; }
      progress('system', l, t);
    };
    // Файлы по запросу: оглавление и стартовый набор (недоступны — пакет целиком, loadGame). Ядро тем временем качается дальше
    const gameP = loadGame(opts, progress, ctl.signal, log);
    const sysP = Promise.all((opts.systemFiles || []).map((f) =>
      fetchBytes(f.url, 'system', (ph, l, t) => sysProgress(ph, l, t, f.url), ctl.signal)
        .then((data) => ({ path: safeRelPath(f.path), data }))
        // Звуковой шрифт не пропускаем при ошибке: mkxp.json уже указывает на него, а без загруженного файла ядро молчит
        // (запасного GMGSx нет) — лучше показать ошибку загрузки, чем начать игру без MIDI-музыки
    ));
    const savesP = Promise.resolve(opts.saves || []);
    // Ошибку загрузки увидим ниже, в await; здесь только гасим «необработанный отказ», пока ждём ядро
    for (const p of [gameP, sysP, savesP]) p.catch(() => {});

    let wasmFail;
    const wasmFailed = new Promise((_, reject) => { wasmFail = reject; });
    const instantiateWasm = (imports, receive) => {
      (async () => {
        let res;
        try { res = await fetch(opts.core.wasm, { credentials: 'same-origin', signal: ctl.signal }); } catch (e) { throw asNet(e); }
        if (!res.ok) throw asNet(await httpFail(opts.core.wasm, res));
        const total = Number(res.headers.get('Content-Length')) || 0;
        let loaded = 0;
        // Поток кончился сам (flush), а не оборвался: только тогда сбой сборки — про ядро, а не про связь (jspiRefusable).
        // Content-Length сжатого ответа меньше пришедших байт — поэтому «не весь» только при loaded < total
        let whole = false;
        progress('core', 0, total);
        const counted = res.body.pipeThrough(new TransformStream({
          transform(chunk, c) { loaded += chunk.byteLength; progress('core', loaded, total); c.enqueue(chunk); },
          flush() { whole = true; },
        }));
        const streamRes = new Response(counted, { headers: { 'Content-Type': 'application/wasm' } });
        let out;
        try {
          if (WebAssembly.instantiateStreaming) out = await WebAssembly.instantiateStreaming(streamRes, imports);
          else out = await WebAssembly.instantiate(await streamRes.arrayBuffer(), imports);
        } catch (e) {
          // Сборка отказала, пока поток ещё шёл (CompileError/LinkError) — это ядро, не связь; оборванный файл отказывает уже по концу потока
          throw (whole ? total > 0 && loaded < total : !isBuildError(e)) ? asNet(e) : e;
        }
        receive(out.instance, out.module);
      })().catch((e) => wasmFail(e));
      return {};
    };

    // Ядро скачать, скомпилировать и поднять — фаза 'core': не вышло — страница может взять другую сборку (chooseCore)
    try {
      let factory;
      try { factory = (await import(opts.core.js)).default; } catch (e) { throw isBuildError(e) ? e : asNet(e); }
      Module = {
        canvas,
        noInitialRun: true,
        instantiateWasm,
        print: onLine,
        printErr: onLine,
        stdin: () => null, // stdin пуст: иначе Emscripten в браузере спрашивает его через prompt()
        noExitRuntime: true, // не выходить из рантайма после pauseMainLoop() в stop() (см. шапку «Остановка»)
        onExit: (code) => { const box = boxNow(); finishExit({ code, message: box || `core exited (${code})`, reason: box ? 'msgbox' : 'quit' }); },
        onAbort: (what) => finishExit({ code: -1, message: boxNow() || 'abort: ' + what, reason: 'abort' }),
        postMainLoop: onFrame,
        // Сборка 3 (см. шапку): на паузе пришедшие байты ждут её снятия, после остановки — навсегда; кадр, ждавший файл,
        // кончился — отдать нажатия
        lazyGate: () => (stopped ? new Promise(() => {}) : paused ? new Promise((r) => gateWaiters.push(r)) : null),
        onLazyIdle: () => {
          const list = keyQueue;
          keyQueue = [];
          if (!stopped && !exited) for (const [code, down] of list) sendKey(code, down);
        },
      };
      await Promise.race([factory(Module), wasmFailed]);
      if (jspi && !(Module.LZ && typeof Module.LZ.call === 'function')) throw new Error('the engine build has no JSPI support');
    } catch (e) {
      throw Object.assign(e instanceof Error ? e : new Error(String(e)), { phase: 'core' });
    }
    FS = Module.FS;
    session.fs = FS;
    hookClose();

    // 2. Файлы в MEMFS без копий; свои ссылки сразу отпускаем
    for (const d of [CONTENT_DIR, SYSTEM_DIR, SAVE_ROOT, STATE_DIR]) FS.mkdirTree(d);
    const game = await gameP;
    const lazy = game.lazy;
    let gameBytes = game.bytes;
    // Title и движок известны вызывающему — пакет не разбираем (наш поток — ZIP64, его разбор здесь и не нужен)
    const info = (opts.saveTitle && opts.engine) || !gameBytes ? { title: opts.saveTitle || null, engine: opts.engine || null } : readGameInfo(gameBytes);
    if (opts.saveTitle) info.title = opts.saveTitle;
    if (!opts.engine && info.engine) xp = info.engine === 'xp';
    let contentPath;
    if (lazy) {
      // Сборка 3: ждать файл может только стек promising (кадр, main); из обработчика события кусок берёт синхронное чтение
      contentPath = lazy.mount(FS, CONTENT_DIR + '/game', jspi ? { canWait: () => !!(Module && Module.LZ && Module.LZ.running) } : {});
      gameDirs = lazy.dirs();
      session.lazy = lazy;
      session.files = 'lazy';
    } else {
      contentPath = CONTENT_DIR + '/' + safeFileName(opts.game.fileName);
      try { gameDirs = zipDirs(gameBytes); } catch { /* не zip — папок не повторим */ }
      FS.writeFile(contentPath, gameBytes, { canOwn: true });
      gameBytes = null;
      session.files = 'package';
    }
    let sys = await sysP;
    for (const f of sys) {
      const full = SYSTEM_DIR + '/' + f.path;
      FS.mkdirTree(full.slice(0, full.lastIndexOf('/')));
      FS.writeFile(full, f.data, { canOwn: true });
    }
    sys = null;

    // 3. Сейвы — в папку, которую выберет движок (см. шапку)
    initialSaves = (await savesP).map((s) => ({ name: safeFileName(s.name), data: s.data, mtime: s.mtime }));
    watchDir = SAVE_ROOT + '/mkxp-z/Saves/' + saveFolderName(info.title);
    placeSaves(watchDir);
    baseline();

    FS.writeFile(CONFIG_PATH, retroarchConfig(xp, lat));
    const pad = retroPadKeys(xp);
    codes = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', ok: DOM_CODE[pad.ok], cancel: DOM_CODE[pad.cancel], menu: DOM_CODE[pad.cancel], dash: DOM_CODE[pad.dash] };
    if (stopped) throw new Error('stopped');
    progress('start', 0, 1);

    // 4. Наши слушатели — до ядра, чтобы в фазе перехвата идти первыми
    listen(window, 'keydown', physical, true);
    listen(window, 'keyup', physical, true);
    listen(window, 'blur', releaseAll);
    for (const ev of ['touchend', 'pointerup', 'click', 'keydown']) listen(document, ev, resumeAudio, { capture: true, passive: true });
    listen(window, 'pagehide', flushSaves);
    listen(document, 'visibilitychange', () => {
      if (document.visibilityState === 'hidden') { releaseAll(); flushSaves(); }
    });

    // Кадры ядра — через нас: на паузе они ждут (см. origRAF выше)
    if (typeof origRAF === 'function') {
      window.requestAnimationFrame = function requestAnimationFrame(cb) {
        if (paused) { heldFrames.push(cb); return 0; }
        return requestFrame(cb);
      };
      rafPatched = true;
    }

    // Ядро получает наш AudioContext вместо нового; закрыть его само не может — закроем в stop(). Включить его
    // само (resume) оно может, но не на паузе и не после stop() (см. шапку «Звук»)
    if (audio) {
      const proto = (origAC || origWAC).prototype;
      const shared = function AudioContextShared() { return audio; };
      shared.prototype = proto;
      audio.close = () => Promise.resolve();
      // Следим за очередью звука: где кончается последний поставленный кусок (для темпа 'audio')
      const createSource = proto.createBufferSource;
      audio.createBufferSource = function () {
        const node = createSource.call(audio);
        const start = node.start;
        node.start = function (when = 0, ...rest) {
          try {
            const end = when + (node.buffer ? node.buffer.duration : 0);
            if (audioEnd === null || end > audioEnd) audioEnd = end;
          } catch { /* учёт очереди не должен мешать звуку */ }
          return start.call(node, when, ...rest);
        };
        return node;
      };
      audio.resume = () => (paused || stopped ? Promise.resolve() : proto.resume.call(audio));
      window.AudioContext = shared;
      if (origWAC) window.webkitAudioContext = shared;
      audioPatched = true;
    }

    // 5. Старт. Слушатели, которые ядро повесит на window/document/холст, запоминаем, чтобы снять в stop()
    const targets = [window, document, canvas];
    for (const t of targets) {
      t.addEventListener = function (type, fn, o) {
        recorded.push([t, type, fn, o]);
        return EventTarget.prototype.addEventListener.call(this, type, fn, o);
      };
    }
    try {
      // Сборка 3: main может ждать файл — ждём его конца (LZ.call не отклоняется: сбой ядра уходит в onAbort)
      if (jspi) await Module.LZ.call(() => Module.callMain([contentPath, '-c', CONFIG_PATH]));
      else Module.callMain([contentPath, '-c', CONFIG_PATH]);
    } finally {
      for (const t of targets) delete t.addEventListener;
    }
    // Остановили, пока main ждал файл, — сессия уже закрыта, опрос сейвов не нужен
    if (stopped) return session;
    pollTimer = setInterval(() => { if (!stopped) collect(false); }, POLL_MS);
    progress('start', 1, 1);
    return session;
  } catch (e) {
    stopped = true;
    cleanup();
    Module = null;
    FS = null;
    throw e;
  }
}
