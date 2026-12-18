// Сцены игры, которых нет в файлах-картинках: их собирает само событие — показывает слои и кадры (команды
// «Показать картинку», «Переместить», «Стереть», скрипты и плагины анимации), между ними реплики и паузы. Игру не
// запускаем: событие «прокручиваем» на бумаге и снимаем кадр на каждой реплике и паузе — какие картинки в этот миг на
// экране. Кадр потом склеивает ffmpeg (gallery.js, renderFrame). Что умеем и чего нет:
//   есть   — показать, переместить (конечное положение), стереть (и диапазоном номеров плагина), общие события внутри; все ветки «Если» и все
//            варианты выбора (варианты сцены: одежда, состояние героини), каждая — от того, что было до развилки;
//            переменные и переключатели, которые событие само ставит (условие с ними — по-настоящему, цикл со
//            счётчиком — до конца); скрипт «$gameScreen.showPicture(…)» с простыми выражениями, ручка картинки
//            («$picture = screen.pictures[$layer4]» и «.show(…)», «.move(…)», «.erase()»; слот — число или имя с цифрами
//            на конце), шаблон «`${$e_name}-base0`» с известной частью, «$gameTemp.reserveCommonEvent(n)» с известным
//            номером (в том числе «K + $gameVariables.value(V)»: событие K+n само начинает с V=n); плагин
//            PictureAnimation (кадры-файлы и листы кадров); Spine-плагины PictureSpine и PKD Spine2DPlayer и Live2D-плагины
//            PictureLive2D и Live2DInterfaceMZ — только для сценария плеера (врезка поверх картинок сцены, шаги spine и l2d),
//            в кадры альбомов не попадают; имя с переменной,
//            которой не знаем, — все подходящие файлы; вызов функции, которой не знаем, со строкой первым аргументом («getName("имя", true)») — имя из этого
//            начала с неизвестным хвостом (одежда, номер кадра), тоже все подходящие файлы; условие «Если» над переменной со строкой — как в движке (строка без
//            неизвестной части сравнивается ===, >=, …); склеенные картинки DarkPlasma_ComposePicture: слои к базе по
//            номеру, имена из «\v[n]» читаются заново на каждом снимке, смена лица в сцене — новый кадр;
//            выбор по неизвестной переменной цепочкой «Если» (цвет волос, одежда — 3+ значения, каждое кладёт свой файл в один
//            номер): главным остаётся файл последней ветки, остальные — варианты, но только у основы (над номером что-то
//            лежит — лицо, руки, под ним ничего) и только если файл — плотная картинка на весь экран (CG), не больше 12 значений и один раз
//            за сцену, без пауз — не кадры анимации;
//            одежда, голова и фигура в рост (прозрачные слои, портреты) и гардероб на 20 значений — не варианты сцены, их не размножаем;
//            под частичной CG (фигура на прозрачном холсте) в кадре остаются картинки во весь экран, что игра положила номером ниже (пар, дымка) и фон-слой («bg» в имени, в том числе с прозрачными местами) под ней; фон в папке с «UI» в имени — пол, если его показывают считанные сцены; слои стоячей фигуры, чьё тело и лицо — портрет, в склейку не идут целиком; ролики-петли
//            достаются событию, назвавшему их точно, а общий обработчик с переменной делит остаток;
//            «Если переключатель включён» над двумя ветками с теми же картинками, который событие само выключает дальше (флаг «первый вызов»), при неизвестном
//            переключателе идёт по «иначе»;
//            кадр сцены-панели (стопка деталей без CG): под первой деталью на том же месте лежит CG, на которой её рисуют (тело, комната),
//            — она основа стопки со всем, что между ними (фон-backdrop основой не берём: у разговоров «портрет на фоне» это дало бы
//            ложные сцены); кадр помнит прежний вид без неё (was) — оценку распознавания берёт у него, пока своей нет;
//            кадры развилки «Если» (конец своей ветки и варианты других), за которой игра сразу кладёт лицо, одежду или пар, —
//            получают эти детали (mergeForks, на первом кадре с репликой или паузой), если кадры — один набор номеров или с одной
//            лишней деталью, картинку развилки не стёрли, добавка — деталь (не портрет, не фон, не новая основа) и деталей в ней не больше, чем вдвое
//            против самого кадра; то, что игра кладёт лишь «если» (одиночное «Если» по неизвестному условию), не добавляется; до добавки кадр тоже помнит (was);
//            набор наложений — пять и больше «Если» подряд по флажкам (переключатель, состояние героя), что кладут слои на разные номера,
//            и среди имён есть уровни (glow0, glow1, glow2 — три и больше, накладки не больше половины холста: наряд или причёска hair1, hair2, hair3 — не уровни): при неизвестных флажках главный путь не берёт ни одного,
//            а не кладёт все разом; наборы без уровней (кожа, волосы, лицо, одежда) идут как раньше;
//            имя героя, которое сцена ставит сама, и бросок случайного числа — только для сценария плеера: игра играет одну
//            ветку выбора по имени, остальные из сценария убираем; кадры от этого не зависят;
//   нет    — картинка из имени, что собрано функцией без строки-начала («padZero» и деление в середине, имя из таблицы), и из такого общего имени, что подходит больше ALT_MAX файлов
//            (лицо «[Face]1-» + номер, тело «ba_» + поза): ни одна не берётся — первая по номеру была бы чужой чаще, чем нужной;
//            добавки к кадрам развилки, что игра кладёт не сразу после неё (после реплики или на другой развилке); слоёв из набора наложений в кадрах (нужное состояние сцена знает, только если событие само ставит флажок); положение по переменной, которой не знаем (ставим 0,0), режимы смешивания, поворот и оттенок (и у слоёв склеенной картинки — тоже).
//            Вызов страницы другой карты («MapEvent.call(карта, событие, страница)», KNS_EventCall) — не идём: сцена на карте, что
//            складывает CG на вспомогательных страницах, получает слои только на самой странице. Карту под фигурой без
//            фона (игра рисует H прямо поверх карты) рисуем, только если знаем место (камера прогона, mapFloor.js), иначе кадр на чёрном.
//            Копии одной сцены (повторы, тестовая карта, комната воспоминаний) отдельно не считаем: картинка, что показывают больше
//            CG_REUSE событий, остаётся общей, как и было, — у сцены, которую игра показывает из пяти мест, CG может не набраться.
//            Пробовали узнавать копии по картинкам и репликам — разные разговоры с теми же стоячими картинками и экраны мини-игр
//            тоже выглядели копиями и становились CG-сценами в других играх: не делаем.
// Сцена — то, где идут картинки во весь экран (CG и слои), не портреты в разговоре: портрет повторяется во многих
// событиях, CG — в одном-двух

const { notName } = require('./sceneCast.js');
const { cellFile } = require('./galleryPaCells.js');
const speaker = require('../utils/speaker.js');
const galleryCodeCg = require('./galleryCodeCg.js');

const MAX_DEPTH = 3;
const MAX_FRAMES = 200;
// Выбор по одному вопросу («Если переменная = 0… = 1… = 11»), где каждая ветка крутит свою анимацию: игра выполняет одну ветку,
// а обход идёт по всем подряд. Ветка с этим числом кадров и больше — отдельный клип и считает MAX_FRAMES на себя; меньше —
// шаг счётчика («кадр по номеру»), её кадры остаются общими. ARM_FRAMES — предел на всё событие: веток много, а время сборки одно
const ARM_MIN = 3;
const ARM_FRAMES = 1200;
const MAX_STEPS = 8000;      // команд на сцену: общие события зовут друг друга, лишнее не крутим
const LOOP_MAX = 40;         // проходов цикла: счётчик кадров анимации крутит его до конца, вечный цикл — нет
const ALT_MAX = 40;          // файлов на имя с неизвестной переменной: больше — имя слишком общее («tachie/» + кто), не гадаем
const ANIM_CELLS = 200;      // кадров анимации плагина в клип (больше плагин и не умеет)
const ANIM_FRAMES = 1500;    // кадров анимаций плагина на сцену — свой предел: они не вытесняют кадры сцены
const CG_REUSE = 3;          // картинка в большем числе сцен — портрет или фон, не CG
const CE_CALLERS = 13;       // мест, откуда зовут общее событие со сценой: столько и больше — оно вспомогательное, не сцена
const ANIM_WAIT = 12;        // кадров игры: пауза короче — раскадровка анимации, длиннее — смена кадра сцены
const SWAP_WAIT = 20;        // кадров игры на показ у смены двух картинок без реплик (поршень по 15 — 4 в секунду): медленнее — смена позы
const SWAP_MIN = 4;          // показов подряд у такой смены: A B A B — повтор, A B A — ещё нет (моргнула и вернулась)
const SWAP_FADE = 0.6;       // яркость одной картинки смены ниже этой доли от другой — затемнение или вспышка, а не поршень
const SWAP_SHEET = 0.97;     // рамка рисунка картинки смены от края до края холста (с этим запасом) — лист-эффект во весь экран
const MENTIONS_MAX = 30;     // имён картинок в аргументах плагинов и скриптов события: больше — это список предзагрузки, не сцена
const CHAIN_ALTS = 12;       // вариантов цепочки выбора: цвет волос — 7, гардероб — 20+ и это слой, а не сцена: больше — не раскрываем
const ALT_FRAMES = 60;       // кадров из других веток на сцену: «гардероб» (одежда × стадия) дал бы тысячи
const WILD = '\u0001';       // часть имени, которой не знаем (переменная)
// Начальные состояния системы CG из кода игры (galleryCodeCg): героиня без детей и с одним ребёнком; рентген выключен —
// его врезки зеркальные, а склейка зеркала не умеет. Считаем один раз на спецификацию игры (состояние не меняется: run() отдаёт копию)
const CG_ACTORS = [{}, { proxyBabies: 1 }];
const CG_BASES = new WeakMap();
function cgBases(spec) {
    if (!CG_BASES.has(spec)) CG_BASES.set(spec, CG_ACTORS.map((actor) => galleryCodeCg.newState(spec, { actor, config: { xray: false } })));
    return CG_BASES.get(spec);
}
const SCRIPT_STEPS = 1500;   // шагов сценария на сцену (картинка, реплика, звук, пауза): длиннее плеер всё равно не пролистают
const EXT_STEPS = 20000;     // команд на сцену из разворота ExternMessage (и из общих событий, что он зовёт): свой счёт, чтобы
                             // диалог из CSV не съедал MAX_STEPS сцены — иначе страницы CG выпадали бы из альбомов
const EXT_SCRIPT = 1500;     // шагов сценария от разворота ExternMessage: длинный разговор не вытесняет шаги самой сцены
const AUDIO_KIND = { 241: 'bgm', 245: 'bgs', 249: 'me', 250: 'se' };
// Ролики на экране (MoviePicture на картинке, PKD_VPlayer, «Показать видео»): шагом vid для плеера
const VID_MAX = 4;           // роликов разом (верхние): больше на телефоне не потянуть
const VID_STEPS = 400;       // шагов роликов (vid, vwait) на сцену — свой счёт: реплики из-за них не уходят за SCRIPT_STEPS
const PRELOAD_LIMIT = 10;    // «MP_SET_LIMIT n f», f ≤ 10 кадров — подгрузка ролика (показать и стереть), не показ
const VSCENE_LINES = 3;      // реплик под своим роликом сцены — сцена из одних роликов
const VSCENE_PAGES = 3;      // страниц одного события карты с тем же роликом — это персонаж стоит (NPC), не сцена
const LATE_LINES = 10;       // реплик в позднем событии, чтобы стать второй сценой чужого альбома (решение владельца)
const ASCENE_LINES = 5;      // реплик в сцене с анимацией: короче — реплика у двери, а не сцена
// Ролик, который не сцена: персонаж стоит («idle», «待機»), NPC, титульный экран, меню, «図鑑» — как NOT_CG у картинок
const VIDEO_NOT_SCENE = /idle|待機|(?:^|[_\-/ ])npc|title|タイトル|menu|メニュー|zukan|図鑑/i;
// Движение в сценарии: анимации плагина играют под репликами, циклы-анимации события — по кругу, экран гаснет и светлеет
const LOOP_SCRIPT = 160;     // шагов сценария на повторы одного цикла-анимации (проходы 2…N), потом — как раньше, тихо
const LOOP_SCRIPT_WAIT = 1800; // кадров игры в повторах цикла: дольше смотреть одно и то же незачем
const DECOR_MAX = 600;       // шагов «украшений» на сцену (затемнения, повторы цикла, анимации на том же экране): своя полоса, реплики не вытесняют
const ANIM_STEP = 120;       // кадров одной анимации в сценарии (плеер держит все в памяти); больше — выборка по сетке
const ANIM_LCM = 1200;       // кадров игры в круге анимации: общее кратное темпов, дольше — кратное самого длинного
const FADE = 24;             // кадров игры на затемнение командами 221 и 222
// Параллельные страницы, которые включает сцена (страница карты «параллельно» с условием, общее событие «параллельно»
// с переключателем): их петля идёт под репликами сцены
const PAR_MAX = 60;          // включений и пересчётов параллельных страниц на сцену
const PAR_STEPS = 4000;      // команд на проходы одной страницы
const PAR_WAIT = 30;         // кадров игры на кадр петли: медленнее — таймер, слайд-шоу, интерфейс, не анимация сцены
const PAR_FRAMES = 1500;     // кадров клипов параллельных страниц на сцену
const PAR_SCRIPT = 400;      // кадров петель параллельных страниц в сценарии плеера на сцену
// Spine в сценах (PictureSpine: скелет на картинке; PKD Spine2DPlayer: CreateSAnim/SAnim/RemoveSAnim). Шаг spine — снимок
// одного слоя; в кадры альбомов он не идёт, поэтому альбомы, обложки и обрезки от него не меняются
const SPINE_SAYS = 2;        // реплик под скелетом набора, чтобы событие без картинок стало сценой его альбома Spine
const SPINE_SETS = 4;        // наборов в одном событии: комната воспоминаний и «случайная ловушка» перебирают все — не сцена
const SPINE_REUSE = 10;      // событий, что показывают набор «чужим» общим событием: полоска «желание», боевая кукла — интерфейс
const L2D_REUSE = 20;        // событий с одной моделью Live2D: больше — портрет говорящего (у Amber Lane 50+), а не сцена (у моделей сцен — до 16
                             // с копиями из комнаты воспоминаний). Своё/чужое здесь не различаем: модель показывают общие события-«кирпичи»
const SPINE_STEPS = 300;     // шагов spine на сцену — свой счёт: реплики из-за них не уходят за SCRIPT_STEPS (в игре — до 12)
// Live2D живёт в тех же слоях и на тех же пределах, что Spine (шаг l2d вместо spine): модель — набор, движения — анимации
const isRig = (x) => x.k === 'spine' || x.k === 'l2d';
// Ветки выбора в сценарии (выбор кнопками в плеере): вариант — отдельный прогон события, где на этом выборе взят он
// (env.force), из прогона берём кусок между метками opt и join. Главный путь, кадры и альбомы — из первого прогона, как раньше
const CHOICE_OPTS = 9;       // вариантов с ветками на выбор (клавиши 1–9), остальные — «big»
const CHOICE_DEPTH = 3;      // уровней выбора внутри ветки: дерево не растёт без конца (в библиотеке встречалась глубина 2)
const ROUTES_MAX = 24;       // прогонов веток на сцену: меню на 40 вариантов не крутит 40 сцен
const ROUTE_STEPS = 1500;    // шагов веток на сцену (как SCRIPT_STEPS): файл сценария не вырастет больше чем вдвое
// Прогонов веток на игру: дальше выборы — без веток. Предел — по счёту прогонов, а не по времени: какие выборы получат кнопки, не
// зависит от скорости машины (ночью процессор тормозится, прод делит его с проверками), и пересборка даёт тот же набор веток. Раньше
// был только предел 30 с на игру: поздние сцены оставались без кнопок, и каждый раз разные. Одна сцена больше ROUTES_MAX не берёт.
// Выборы, оставшиеся без веток из-за пределов, считаются (budget.left) и пишутся в журнал сборки
const GAME_ROUTES = 6000;
// Аварийные потолки времени: в обычной сборке до них не доходит (замер 12.12, Mirror Lake с 10 000 выборов: 3 193 прогона по ~12 мс,
// 39 с днём), они только не дают сборке встать на испорченных данных. Сработал потолок — набор веток снова зависит от машины, это
// видно в журнале сборки
const ROUTES_MS = 300000;      // на игру
const SCENE_ROUTES_MS = 20000; // на сцену
const JUMP_MAX = 8;          // переходов к метке в ветке варианта, выбранного за игрока (прогон ветки выбора)
const MARK = new Set(['opt', 'join']);
// Своё содержание у ветки: реплика, выбор или картинка на экране. Один звук, вспышка или пауза («сцена ещё закрыта» в меню
// комнаты) — как пустой вариант: выбор от него кнопками не становится
const SHOWS = new Set(['say', 'choice', 'pics', 'pic', 'anim', 'vid', 'spine', 'l2d']);
// --- Камера бумажного прогона: игра рисует CG-фигуру поверх живой карты, и чтобы подложить под неё комнату (mapFloor.js),
// прогон помнит карту, клетку игрока (или положение экрана), прокрутки, тон экрана, затемнение, бой и параллакс. Снимок —
// объект, который не меняется: команда ставит новый, кадр хранит ссылку. how — насколько точно знаем место: A — сцена сама
// перенесла игрока или карта не больше экрана, A- — игрок у события сцены, B1 — единственный вход на карту, B2 — самый
// частый из нескольких (или место сдвинули тем, чего не знаем: случайный шаг, зум плагином), C — сцену зовут из разных комнат
// Под какие места рисуем пол: A, A-, B1 и B2 (B2 — та же комната со сдвигом на несколько клеток), C — нет (чёрный фон)
const FLOOR_HOW = new Set(['A', 'A-', 'B1', 'B2']);
// Тон экрана темнее этого по всем трём цветам — карта и в игре почти чёрная: пола не рисуем, фигура на чёрном честнее
const FLOOR_DARK = -200;
// Шаги «Задать маршрут» для игрока (205): код → сдвиг клетки (1–4 — прямо, 5–8 — наискосок)
const ROUTE_STEP = { 1: [0, 1], 2: [-1, 0], 3: [1, 0], 4: [0, -1], 5: [-1, 1], 6: [1, 1], 7: [-1, -1], 8: [1, -1] };
// Скрипт двигает камеру: перенос, «поставить игрока», «центр», положение экрана. Числа — прямо в скрипте, иначе не знаем
const JS_TRANSFER = /\$gamePlayer\s*\.\s*reserveTransfer\s*\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/;
const JS_LOCATE = /\$gamePlayer\s*\.\s*(locate|center)\s*\(\s*(-?\d+)\s*,\s*(-?\d+)\s*\)/;
const JS_DISPLAY = /\$gameMap\s*\.\s*setDisplayPos\s*\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\)/;
const JS_SCROLL = /\$gameMap\s*\.\s*startScroll\s*\(\s*([2468])\s*,\s*(\d+)/;
// Камера, которую мы не повторим (зум, свободная камера, «фокус» плагином; прокрутка скриптом без чисел): место — B2
const JS_CAMERA = /startZoom|setZoom|\$gamePlayer\s*\.\s*(?:locate|center)\s*\(\s*[^\d\s-]|startScroll\s*\(\s*[^\d\s]/;
const PLUGIN_CAMERA = /zoom|camera|scroll|focus|カメラ|スクロール|ズーム/i;
const PLUGIN_NOT_CAMERA = /skit|message|window|text|picture|ピクチャ/i;
// Начальная камера источника: env.at от сборки (galleryScenes.placeSources) — { map, x, y, how } или { battle }
function camStart(env) {
    const at = env && env.at;
    if (!at) return null;
    if (at.battle) return { battle: true };
    if (!(Number(at.map) > 0)) return null;
    return { map: Number(at.map), ...(Number.isFinite(at.x) && Number.isFinite(at.y) ? { x: at.x, y: at.y } : {}), how: at.how || null };
}
// Что меняет пол под тем же экраном: карта, тон и параллакс. Кадров это не делит (их число решает, разговор это или сцена) — по
// нему сценарий ставит метку cam, и плеер показывает другую комнату под той же фигурой. Клетка игрока на той же карте пол не
// меняет, если экран упёрся в край (решает сборка по камере после упора). Без карты камеры для пола нет
const camKey = (cam) => (cam && cam.map != null ? JSON.stringify([cam.map, cam.tone || null, cam.par || null]) : '');
// Камера, под которую пол вообще можно рисовать: карта известна, не бой, экран не погашен (221 без 222) и не почти чёрный,
// место не «C». Под какой именно — решает сборка (info.floorOf): карта читается, тайлов на экране хватает
// После переноса (carry) — только когда сцена уже показала картинку на новой карте: картинки, оставшиеся с прежней карты, —
// конец сцены или выход из комнаты воспоминаний («★回想シーン終了処理» переносит на улицу), а не её место
function floorCam(cam) {
    if (!cam || cam.map == null || cam.battle || cam.dark || cam.carry) return false;
    if (Array.isArray(cam.tone) && cam.tone.slice(0, 3).every((v) => Number(v) <= FLOOR_DARK)) return false;
    return cam.how == null || FLOOR_HOW.has(cam.how);
}
// Сомнительное место. На развилке по тому, чего прогон не знает (выбор игрока, переключатель без значения), прогон идёт по одной
// ветке, а игра — по той, что выпадет. Если от ветки зависит, в какой комнате игрок (во взятой ветке сменилась карта камеры или в
// другой ветке стоит перенос на другую карту), кадры после развилки — их игра показывает при любой ветке — стоят в угаданной
// комнате: камера с doubt, пола нет (composeFrames), как и без места (Mirror Lake: «マップ設定» по «$gameMap.mapId()==24» зовёт квест, что
// переносит в школьный коридор, и баня вставала на коридор). Кадры внутри ветки после её переноса бывают только с ним — их комната
// своя. Перенос после всех кадров (проснулся дома) ни на что не влияет. Правило только снимает пол: ветки и кадры прежние
// Переносы куска списка: 201 (прямо — номер карты, по переменным — unknown) и скрипт reserveTransfer, и в общих событиях, что он
// зовёт, на любой глубине. Ответ общего события запоминаем; в петле CE→CE звено без петли считается неполным — петли редки
const TRANSFER_JS = /\$gamePlayer\s*\.\s*reserveTransfer\s*\(\s*([^,)]*)/g;
const CE_MOVES = new WeakMap();
function movesIn(cmds, s, e, ces, out, seen) {
    for (let i = s; i < e; i++) {
        const c = cmds[i];
        if (!c || c.ext) continue;
        const p = c.parameters || [];
        if (c.code === 201) {
            if (p[0] === 0 && Number(p[1]) > 0) out.maps.add(Number(p[1])); else out.unknown = true;
        } else if (c.code === 355 || c.code === 655) {
            for (const m of String(p[0] ?? '').matchAll(TRANSFER_JS)) { if (/^\d+$/.test(m[1].trim())) out.maps.add(Number(m[1])); else out.unknown = true; }
        } else if (c.code === 117) {
            const ce = Array.isArray(ces) ? ces[p[0]] : null;
            if (!ce || !Array.isArray(ce.list) || seen.has(ce.list)) continue;
            let sub = CE_MOVES.get(ce.list);
            if (!sub) {
                seen.add(ce.list);
                sub = movesIn(ce.list, 0, ce.list.length, ces, { maps: new Set(), unknown: false }, seen);
                seen.delete(ce.list);
                CE_MOVES.set(ce.list, sub);
            }
            for (const m of sub.maps) out.maps.add(m);
            if (sub.unknown) out.unknown = true;
        }
    }
    return out;
}
// Не взятая ветка [s, e) уводит игрока с карты from (null — карты не знаем: любой перенос уводит). Ветка, что кончает событие
// (115 на её уровне), к кадрам после развилки не ведёт — её перенос не в счёт. 115 в вызванном общем событии кончает только его
function movesAway(cmds, [s, e], ces, from) {
    const base = cmds[s] ? cmds[s].indent || 0 : 0;
    for (let i = s; i < e; i++) if (cmds[i] && cmds[i].code === 115 && (cmds[i].indent || 0) === base) return false;
    const m = movesIn(cmds, s, e, ces, { maps: new Set(), unknown: false }, new Set());
    return m.unknown || [...m.maps].some((x) => x !== from);
}
// Номер команды в списке, как его видит игра: вставки разворота ExternMessage не считаются (голова ext:'head' стоит за
// строку 401, которую заменила). Списки без вставок — номер как есть
const GAME_AT = new WeakMap();
function gameIndex(cmds, i) {
    if (!GAME_AT.has(cmds)) {
        let at = null;
        if (cmds.some((c) => c && c.ext && c.ext !== 'head')) {
            at = new Int32Array(cmds.length);
            let n = 0;
            cmds.forEach((c, j) => { at[j] = n; if (!(c && c.ext && c.ext !== 'head')) n++; });
        }
        GAME_AT.set(cmds, at);
    }
    const at = GAME_AT.get(cmds);
    return at ? at[i] : i;
}

// Имя картинки, которая не CG: портрет в рост, фон, значок, подсказка, «лицо с эмоцией». Словами целиком:
// «standing_ovation», «facade» — CG
const NOT_CG = /立ち?絵|立绘|背景|タイトル|ステータス|メニュー|(?:^|[_\-/ ])stand(?:ing)?(?:[_\- ]?(?:image|pic))?(?:\d|$|[_\- ]\d)|title|status|menu|screenshot|gameover|(?:^|[_\-/ ])(?:tachie?|tati(?:e)?|bg|guide|button|tips|ui|face|bust|portrait|window|icon|logo|cursor|gauge|dialog|happy|sad|angry|normal|smile|surprised?|a[wk]{1,2}ward|cry|shy|troubled|worried|nervous)(?:[_\-/ ]|\d|$)/i;
// Лицо и эмоция в имени («face», «angry», «smile») — у портрета разговора. Деталь на холсте сцены (слой или CG во весь
// экран) с таким именем — часть CG: лицо героини поверх тела («Ed2_2face_angry» у Dragon Post Office)
const SOFT_NOT_CG = /(?:^|[_\-/ ])(?:face|happy|sad|angry|normal|smile|surprised?|a[wk]{1,2}ward|cry|shy|troubled|worried|nervous)(?=[_\-/ ]|\d|$)/gi;
const notCgPart = (name, kind) => NOT_CG.test(name) && !(['layer', 'cg'].includes(kind) && !NOT_CG.test(name.replace(SOFT_NOT_CG, '_')));
// Годится ли картинка в основу или в CG сцены: мягкие слова («normal», «face», «smile») в имени папки — вариант CG
// («SceneCG_Massage/1-Normal/1-Base-1»), а не портрет: из папок их вычёркиваем, самому имени файла судит полный NOT_CG
// («Wilma Normal», «002Magical_Stand_sad» остаются не-CG)
// Мягкое слово сразу за «base» в имени файла («CG_Hstreaming_base_normal» рядом с «…_base_bf») — вариант основы CG, а не эмоция
// портрета: без этого кадры с такой основой выпадали, как только картинки сцены становились CG
const BASE_SOFT = /((?:^|[_\-/ ])base)[_\- ]+(?:happy|sad|angry|normal|smile|surprised?|a[wk]{1,2}ward|cry|shy|troubled|worried|nervous)(?=[_\-/ ]|\d|$)/gi;
const notCg = (name) => {
    if (!NOT_CG.test(name)) return false;
    const i = String(name).lastIndexOf('/');
    const file = String(name).slice(i + 1).replace(BASE_SOFT, '$1_');
    return NOT_CG.test(i < 0 ? file : `${name.slice(0, i).replace(SOFT_NOT_CG, '_')}/${file}`);
};
// Слово «фон» в имени («1-0z bg», «BG_3-2», «…背景»): у пола под CG (composeFrames) его вычёркиваем, остальное судит NOT_CG
const BG_WORD = /(^|[_\-/ ])bg(?=[_\-/ ]|\d|$)|背景/gi;
const BG_NAME = /(^|[_\-/ ])bg(?=[_\-/ ]|\d|$)|背景/i;

const samePics = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// Края диапазона у команд плагинов «стереть картинки с…по»: имена аргументов MZ (DarkPlasma_ErasePictures — start/end)
const ERASE_RANGE = [['start', 'end'], ['startId', 'endId'], ['from', 'to'], ['開始ID', '終了ID']];

// --- Выражения скриптов: строки, числа, «+», переменные игры и свои переменные скрипта. Чего не знаем — UNKNOWN,
// в строке — WILD (имя файла с неизвестной частью)
const UNKNOWN = Symbol('unknown');
const TOKEN = /\s+|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)|(\d+(?:\.\d+)?)|([A-Za-z_$][\w$]*)|(===|!==|==|!=|>=|<=|&&|\|\||\+\+|--|\+=|-=|.)/gy;
const unesc = (s) => s.replace(/\\(?:x([0-9a-fA-F]{2})|u([0-9a-fA-F]{4})|(.))/g, (m, x, u, c) => (x || u ? String.fromCharCode(parseInt(x || u, 16)) : c));
function tokenize(src) {
    const out = [];
    TOKEN.lastIndex = 0;
    for (let m; TOKEN.lastIndex < src.length && (m = TOKEN.exec(src));) {
        if (m[1]) {
            const q = m[1][0];
            let s = m[1].slice(1, -1);
            // Шаблон `a${b}c` — без значений середины неизвестны (WILD); тело храним в tpl, чтобы evaluate подставил известные
            // части («${$e_name}-base0» при известном «$e_name» — имя целиком, а не «?-base0»)
            const tpl = q === '`' ? s : undefined;
            if (tpl !== undefined) s = s.replace(/\$\{[^}]*\}/g, WILD);
            // «\x1b», «\u001b» — настоящие знаки (скрипт события кладёт в переменную «\x1bN[14]» с ESC вместо косой), прочее — сам знак
            out.push({ t: 'str', v: unesc(s), ...(tpl !== undefined ? { tpl } : {}) });
        } else if (m[2]) out.push({ t: 'num', v: Number(m[2]) });
        else if (m[3]) out.push({ t: 'id', v: m[3] });
        else if (m[4]) out.push({ t: 'op', v: m[4] });
    }
    return out;
}

function evaluate(tokens, env) {
    let at = 0;
    const peek = (k = 0) => tokens[at + k];
    const eat = (v) => (tokens[at] && tokens[at].t !== 'str' && tokens[at].v === v ? (at++, true) : false);
    const text = (v) => (v === UNKNOWN ? WILD : typeof v === 'string' ? v : String(v));
    const num = (a, b, f) => (typeof a === 'number' && typeof b === 'number' ? f(a, b) : UNKNOWN);
    const known = (v) => v !== UNKNOWN && !(typeof v === 'string' && v.includes(WILD));
    const cmp = (a, b, op) => {
        if (!known(a) || !known(b)) return UNKNOWN;
        switch (op) {
            case '==': case '===': return a == b; // eslint-disable-line eqeqeq
            case '!=': case '!==': return a != b; // eslint-disable-line eqeqeq
            case '>=': return a >= b;
            case '<=': return a <= b;
            case '>': return a > b;
            case '<': return a < b;
            default: return UNKNOWN;
        }
    };
    const skipCall = () => { for (let depth = 1; at < tokens.length && depth;) { const v = tokens[at++].v; if (v === '(') depth++; else if (v === ')') depth--; } };
    function args() {
        const out = [];
        if (eat(')')) return out;
        do out.push(expr()); while (eat(','));
        eat(')');
        return out;
    }
    function primary() {
        const t = tokens[at++];
        if (!t) return UNKNOWN;
        if (t.t === 'str' && t.tpl !== undefined) return t.tpl.split(/(\$\{[^}]*\})/).map((x) => (x.startsWith('${') ? text(evaluate(tokenize(x.slice(2, -1)), env)) : unesc(x))).join('');
        if (t.t === 'num' || t.t === 'str') return t.v;
        if (t.v === '(') { const v = expr(); eat(')'); return v; }
        if (t.t !== 'id') return UNKNOWN;
        if (t.v === 'true') return true;
        if (t.v === 'false') return false;
        if ((t.v === '$gameVariables' || t.v === '$gameSwitches') && peek()?.v === '.') {
            const store = t.v === '$gameVariables' ? env.vars : env.sw;
            const m = peek(1)?.v;
            if (m === 'value' && peek(2)?.v === '(') { at += 3; const [n] = args(); return typeof n === 'number' && store.has(n) ? store.get(n) : UNKNOWN; }
            if (m === '_data' && peek(2)?.v === '[') { at += 3; const n = expr(); eat(']'); return typeof n === 'number' && store.has(n) ? store.get(n) : UNKNOWN; }
        }
        if (t.v === 'String' && eat('(')) { const [v] = args(); return text(v); }
        if (t.v === 'Number' && eat('(')) { const [v] = args(); return typeof v === 'number' ? v : known(v) && v !== '' && !Number.isNaN(Number(v)) ? Number(v) : UNKNOWN; }
        if (t.v === 'Math' && peek()?.v === '.' && peek(2)?.v === '(') {
            const f = peek(1).v;
            at += 3;
            const [v] = args();
            return typeof v === 'number' && ['floor', 'round', 'ceil', 'abs'].includes(f) ? Math[f](v) : UNKNOWN;
        }
        return env.js.has(t.v) ? env.js.get(t.v) : UNKNOWN;
    }
    function postfix(v) {
        for (;;) {
            if (peek()?.v === '.' && peek(1)?.t === 'id') {
                const m = peek(1).v;
                at += 2;
                if (eat('(')) {
                    const a = args();
                    if (m === 'padZero' && typeof a[0] === 'number') v = v === UNKNOWN ? WILD : String(v).padStart(a[0], '0');
                    else if (m === 'toString') v = text(v);
                    else v = UNKNOWN;
                } else v = UNKNOWN;
                continue;
            }
            // Вызов функции, которой не знаем («getName("ev_c003", true)»): такие сборщики имени картинки только
            // дописывают к строке-аргументу хвост (одежда, номер кадра), поэтому имя — аргумент и неизвестный хвост
            if (peek()?.v === '(') {
                at++;
                const from = at;
                const a = args();
                at = from;
                skipCall(); // закрывающую скобку ищем заново: сложный аргумент args() мог разобрать не до конца
                v = typeof a[0] === 'string' && a[0] && !a[0].includes(WILD) ? a[0] + WILD : UNKNOWN;
                continue;
            }
            if (peek()?.v === '[') { at++; expr(); eat(']'); v = UNKNOWN; continue; }
            return v;
        }
    }
    function unary() {
        if (eat('-')) { const v = unary(); return typeof v === 'number' ? -v : UNKNOWN; }
        if (eat('!')) { const v = unary(); return typeof v === 'boolean' ? !v : UNKNOWN; }
        return postfix(primary());
    }
    function prod() {
        let v = unary();
        for (;;) {
            if (eat('*')) v = num(v, unary(), (a, b) => a * b);
            else if (eat('/')) v = num(v, unary(), (a, b) => (b ? a / b : UNKNOWN));
            else if (eat('%')) v = num(v, unary(), (a, b) => (b ? a % b : UNKNOWN));
            else return v;
        }
    }
    function sum() {
        let v = prod();
        for (;;) {
            if (eat('+')) {
                const w = prod();
                v = typeof v === 'string' || typeof w === 'string' ? text(v) + text(w) : num(v, w, (a, b) => a + b);
            } else if (eat('-')) v = num(v, prod(), (a, b) => a - b);
            else return v;
        }
    }
    function compare() {
        let v = sum();
        while (peek() && peek().t === 'op' && ['==', '===', '!=', '!==', '>=', '<=', '>', '<'].includes(peek().v)) {
            const op = tokens[at++].v;
            v = cmp(v, sum(), op);
        }
        return v;
    }
    // «и» и «или» — слабее сравнений, «и» сильнее «или»; неизвестное с ложью («и») — ложь, с истиной («или») — истина
    const truth = (v) => (known(v) ? !!v : UNKNOWN);
    function and() {
        let v = compare();
        while (eat('&&')) { const a = truth(v); const b = truth(compare()); v = a === false || b === false ? false : a === true && b === true ? true : UNKNOWN; }
        return v;
    }
    function or() {
        let v = and();
        while (eat('||')) { const a = truth(v); const b = truth(and()); v = a === true || b === true ? true : a === false && b === false ? false : UNKNOWN; }
        return v;
    }
    function expr() {
        const v = or();
        if (eat('?')) {
            const a = expr();
            eat(':');
            const b = expr();
            return v === true ? a : v === false ? b : UNKNOWN;
        }
        return v;
    }
    return expr();
}

// Что может записать общее событие (и те, что оно зовёт): диапазоны переменных и переключателей, самопереключатели, имена
// героев. all — не знаем что (номер из выражения, скрипт в обход setValue, плагин, который сам говорит про переменные).
// Нужно, когда событие не открыли из-за глубины: забываем только это, а не все значения сцены
const WRITES = new WeakMap();
function ceWrites(ces, id) {
    let memo = WRITES.get(ces);
    if (!memo) WRITES.set(ces, (memo = new Map()));
    if (memo.has(id)) return memo.get(id);
    // Всё, что достижимо из события по вызовам, — по одному разу: прежний обход с seen «по пути» заходил в одно и то же событие по
    // каждому пути заново (на графе вызовов Hollowmere — секунды на одно событие, 2^N путей), а потом падал RangeError на push(...x.v),
    // и событие молча выпадало из галереи. Итог — то же объединение записей; стек вместо рекурсии, без push(...большой массив)
    const w = { v: [], s: [], self: false, names: false, all: false };
    const seen = new Set([id]);
    const todo = [id];
    while (todo.length) {
        const list = (ces[todo.pop()] || {}).list || [];
        for (let i = 0; i < list.length; i++) {
            const c = list[i];
            if (!c) continue;
            const p = c.parameters || [];
            if (c.code === 121) w.s.push([p[0], p[1]]);
            else if (c.code === 122) w.v.push([p[0], p[1]]);
            else if (c.code === 123) w.self = true;
            // Ввод числа, выбор предмета, данные места на карте: переменную в p[0] ставит игра или игрок
            else if (c.code === 103 || c.code === 104 || c.code === 285) w.v.push([p[0], p[0]]);
            else if (c.code === 320) w.names = true;
            else if (c.code === 117 && ces[p[0]] && !seen.has(p[0])) { seen.add(p[0]); todo.push(p[0]); }
            else if (c.code === 355 || (c.code === 111 && p[0] === 12)) {
                let src = String(c.code === 355 ? p[0] || '' : p[1] || '');
                while (c.code === 355 && list[i + 1] && list[i + 1].code === 655) src += `\n${list[++i].parameters?.[0] ?? ''}`;
                for (const m of src.matchAll(/\$game(Switches|Variables)\s*\.\s*setValue\s*\(\s*(\d+)\s*,/g)) (m[1] === 'Switches' ? w.s : w.v).push([Number(m[2]), Number(m[2])]);
                // setValue с номером из выражения, запись в _data, самопереключатель скриптом — что записано, не знаем
                const lit = (src.match(/\$game(?:Switches|Variables)\s*\.\s*setValue\s*\(\s*\d+\s*,/g) || []).length;
                if ((src.match(/\.\s*setValue\s*\(/g) || []).length > lit || /\b_data\b|\$gameSelfSwitches/.test(src)) w.all = true;
                if (/setName\s*\(|\._name\b/.test(src)) w.names = true;
            } else if ((c.code === 356 || c.code === 357) && /var(?:iable)?|switch|変数|スイッチ/i.test(JSON.stringify(p))) w.all = true;
        }
    }
    memo.set(id, w);
    return w;
}

// Событие, которое не разобрали, выпадает из галереи — молча это нельзя: так полгода терялись сцены Hollowmere (RangeError в ceWrites).
// Пишем только переполнение стека и памяти (RangeError): остальное — ожидаемые «скрипт со скобками в тысячу уровней». Не больше
// двадцати строк на процесс, чтобы игра с сотней таких событий не залила журнал
let brokenLogged = 0;
function noteBroken(e, where) {
    if (!(e instanceof RangeError) || brokenLogged >= 20) return;
    brokenLogged++;
    console.warn(`[Галерея] событие не разобрано (${where}): ${e.message}`);
}

// Общее событие не открыли — забываем то, что оно могло записать (w из ceWrites)
function forgetWrites(st, w) {
    if (w.all) { st.vars.clear(); st.sw.clear(); st.self.clear(); st.names.clear(); st.rnd.clear(); return; }
    for (const [a, b] of w.v) for (const k of [...st.vars.keys()]) if (k >= a && k <= b) { st.vars.delete(k); st.rnd.delete(k); }
    for (const [a, b] of w.s) for (const k of [...st.sw.keys()]) if (k >= a && k <= b) st.sw.delete(k);
    if (w.self) st.self.clear();
    if (w.names) st.names.clear();
}

// Конец блока в фигурных скобках: j — на «{», результат — сразу за парной «}» (-1, если не закрыта). Строки в кавычках
// скобок не считают
function braceEnd(src, j) {
    let d = 0;
    let q = null;
    for (let i = j; i < src.length; i++) {
        const ch = src[i];
        if (q) { if (ch === '\\') i++; else if (ch === q) q = null; continue; }
        if (ch === '"' || ch === "'" || ch === '`') { q = ch; continue; }
        // Блочный комментарий: апостроф («it's») или скобка в нём не строка и не блок. «//» до конца строки
        if (ch === '/' && src[i + 1] === '*') { const e = src.indexOf('*/', i + 2); if (e < 0) return -1; i = e + 1; continue; }
        if (ch === '/' && src[i + 1] === '/') { const e = src.indexOf('\n', i); if (e < 0) return -1; i = e; continue; }
        if (ch === '{') d++;
        else if (ch === '}' && !--d) return i + 1;
    }
    return -1;
}

// Первое «if (…) {…}» скрипта с ветками «else {…}» и «else if (…) {…}…»: { at — где начинается, cond, a — ветка «если»,
// b — ветка «иначе» (текст, в том числе цепочка else-if) или null, end — где блок кончается }. «if (…) действие;» без скобок
// не трогаем — оно остаётся обычным оператором
function ifBlock(src) {
    let q = null;
    for (let i = 0; i < src.length; i++) {
        const ch = src[i];
        if (q) { if (ch === '\\') i++; else if (ch === q) q = null; continue; }
        if (ch === '"' || ch === "'" || ch === '`') { q = ch; continue; }
        if (ch === '/' && src[i + 1] === '/') { const j = src.indexOf('\n', i); if (j < 0) return null; i = j; continue; }
        if (ch === '/' && src[i + 1] === '*') { const j = src.indexOf('*/', i + 2); if (j < 0) return null; i = j + 1; continue; }
        if (!/^if\s*\(/.test(src.slice(i, i + 12)) || /[\w$.]/.test(src[i - 1] || '')) continue;
        const open = src.indexOf('(', i);
        const cond = callArgs(src, open + 1).join(',');
        let j = open + 1 + cond.length + 1;
        while (/\s/.test(src[j] || '')) j++;
        if (src[j] !== '{') continue;
        const aEnd = braceEnd(src, j);
        if (aEnd < 0) return null;
        const out = { at: i, cond, a: src.slice(j + 1, aEnd - 1), b: null, end: aEnd };
        let k = aEnd;
        while (/\s/.test(src[k] || '')) k++;
        if (!/^else\b/.test(src.slice(k))) return out;
        k += 4;
        while (/\s/.test(src[k] || '')) k++;
        if (src[k] === '{') { const e = braceEnd(src, k); if (e < 0) return out; out.b = src.slice(k + 1, e - 1); out.end = e; return out; }
        const sub = ifBlock(src.slice(k));
        if (sub && sub.at === 0) { out.b = src.slice(k, k + sub.end); out.end = k + sub.end; return out; }
        // «else if (…) действие;» и «else действие;» без скобок: ветка — один оператор до «;» или конца строки. Иначе хвост
        // шёл бы обычным оператором, и ветка «иначе» выполнялась бы всегда
        let sq = null;
        let par = 0;
        let e = k;
        for (; e < src.length; e++) {
            const ch = src[e];
            if (sq) { if (ch === '\\') e++; else if (ch === sq) sq = null; continue; }
            if (ch === '"' || ch === "'" || ch === '`') sq = ch;
            else if (ch === '(') par++;
            else if (ch === ')') par--;
            else if (!par && (ch === ';' || ch === '\n')) break;
        }
        out.b = src.slice(k, e + 1);
        out.end = Math.min(e + 1, src.length);
        return out;
    }
    return null;
}

// Цикл-счётчик порта («i = 71; while (i < 90) { eval(`$layer${n} = i`); i += 1; n += 1 }») раскручиваем текстом: statements()
// скобки отбрасывает, и тело цикла иначе прошло бы один раз. Только когда начало счётчика — число и тело его увеличивает на 1
function unrollCounterLoops(src, st) {
    if (!/\bwhile\s*\(/.test(src)) return src;
    return src.replace(/\bwhile\s*\(\s*([A-Za-z_$][\w$]*)\s*(<=?)\s*(\d+)\s*\)\s*\{((?:[^{}]|\$\{[^{}]*\})*)\}/g, (all, v, op, lim, body, at) => {
        const esc = v.replace(/\$/g, '\\$');
        if (!new RegExp(`(?:^|[\\s;])${esc}\\s*(?:\\+=\\s*1|\\+\\+)\\s*(?:[;\\n]|$)`).test(body)) return all;
        const init = [...src.slice(0, at).matchAll(new RegExp(`(?:^|[\\s;])${esc}\\s*=\\s*(\\d+)\\s*(?=[;\\n]|$)`, 'g'))].pop();
        const from = init ? Number(init[1]) : st.js.get(v);
        const times = typeof from === 'number' ? Number(lim) - from + (op === '<=' ? 1 : 0) : 0;
        return times > 0 && times <= 100 ? Array(times).fill(body).join('\n') : all;
    });
}

// Скрипт на операторы: «;», переводы строк и фигурные скобки вне круглых
function statements(src) {
    const out = [];
    let cur = '';
    let depth = 0;
    let q = null;
    for (let i = 0; i < src.length; i++) {
        const ch = src[i];
        if (q) {
            cur += ch;
            if (ch === '\\') cur += src[++i] || '';
            else if (ch === q) q = null;
            continue;
        }
        if (ch === '"' || ch === "'" || ch === '`') { q = ch; cur += ch; continue; }
        if (ch === '/' && src[i + 1] === '/') { const j = src.indexOf('\n', i); i = j < 0 ? src.length : j - 1; continue; }
        if (ch === '(' || ch === '[') depth++;
        else if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1);
        else if (!depth && (ch === ';' || ch === '\n' || ch === '{' || ch === '}')) {
            if (cur.trim()) out.push(cur.trim());
            cur = '';
            continue;
        }
        cur += ch;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
}

// Аргументы вызова: текст от открывающей скобки до парной закрывающей, по запятым верхнего уровня
// Ручка картинки в скрипте: «screen.pictures[E]» (порт RGSS, KNS_RgssTranslator) и «$gameScreen.picture(E)» — слот E
const HANDLE = /^(?:\bscreen\s*\.\s*pictures\s*\[|\$gameScreen\s*\.\s*(?:_pictures\s*\[|picture\s*\())/;
function callArgs(src, from) {
    const out = [];
    let depth = 0;
    let q = null;
    let cur = '';
    for (let i = from; i < src.length; i++) {
        const ch = src[i];
        if (q) { cur += ch; if (ch === '\\') cur += src[++i] || ''; else if (ch === q) q = null; continue; }
        if (ch === '"' || ch === "'" || ch === '`') { q = ch; cur += ch; continue; }
        if (ch === '(' || ch === '[' || ch === '{') depth++;
        if (ch === ')' || ch === ']' || ch === '}') {
            if (!depth) { out.push(cur); return out; }
            depth--;
        }
        if (ch === ',' && !depth) { out.push(cur); cur = ''; continue; }
        cur += ch;
    }
    out.push(cur);
    return out;
}

const PA_DIR = { 縦: 'v', v: 'v', vertical: 'v', 横: 'h', h: 'h', horizon: 'h', 連番: 'n', n: 'n', number: 'n' };

// Ветки блока, который начинается на i: [[начало, конец)…] и где он кончается. «Если» — до 411/412, выбор — 402/403
// до 404, бой — 601/602/603 до 604: всё на том же отступе
function blockOf(cmds, i) {
    const ind = cmds[i].indent || 0;
    const code = cmds[i].code;
    const heads = code === 111 ? [411] : code === 102 ? [402, 403] : [601, 602, 603];
    const last = code === 111 ? 412 : code === 102 ? 404 : 604;
    const branches = [];
    let start = code === 111 ? i + 1 : -1;
    for (let j = i + 1; j < cmds.length; j++) {
        const c = cmds[j];
        if (!c || (c.indent || 0) > ind) continue;
        if (heads.includes(c.code) && (c.indent || 0) === ind) { if (start >= 0) branches.push([start, j]); start = j + 1; continue; }
        if (c.code === last && (c.indent || 0) === ind) { if (start >= 0) branches.push([start, j]); return { branches, end: j }; }
        // Блок оборвался (бой без веток «победа/поражение» — обычная команда): что успели — ветками
        if (start >= 0 && code === 111) branches.push([start, j]);
        return { branches, end: j - 1 };
    }
    if (start >= 0) branches.push([start, cmds.length]);
    return { branches, end: cmds.length - 1 };
}

// Цепочки выбора по имени и броску. Игра пишет «если имя = А — звук А; если имя = Б — звук Б…» подряд, и выполняется
// одна ветка. Мы же идём по всем ветвям (кадры альбомов так и считаются), и в сценарии оказываются звуки всех сразу.
// Сцена знает имя героя (команда «Изменить имя») и бросок («Переменная: случайное»), и тогда лишнее убираем из
// сценария уже после обхода ветки; кадры, альбомы и обрезки от этого не зависят — обход остаётся как был
const CHAIN_MIN = 3;                                   // разных значений одного вопроса, чтобы подряд идущие «Если» были выбором
const INSTANT = new Set(['snd', 'stop', 'pics', 'fx']); // шаги без времени: ветка из одних них не читается и не ждёт; остальное — содержание
const SCREEN = new Set(['pics', 'anim', 'vid', 'spine', 'l2d']);      // состояние экрана: не выкидываем, его мог записать только пропущенный шаг
const OVERLAP = new Set(['se', 'me']);                 // звуки, что играют вместе; музыка, фон и голос в плеере — по одному
const chainMemo = new WeakMap();

// Что проверяет условие «Если»: { key — о чём, val — с чем сравнивает } или null (не равенство)
function askOf(p) {
    if (p[0] === 1 && p[2] === 0 && p[4] === 0) return { key: `v${p[1]}`, val: String(p[3]) };
    if (p[0] === 4 && (p[2] === 1 || p[2] === 2)) return { key: `a${p[1]}:${p[2]}`, val: String(p[3]) };
    if (p[0] === 12) {
        const m = /^\s*(.+?)\s*===?\s*("[^"]*"|'[^']*'|-?\d+(?:\.\d+)?)\s*$/.exec(String(p[1] || ''));
        if (!m || /&&|\|\||<=|>=|!=|==|<|>|\?/.test(m[1])) return null;
        const num = /^-?\d/.test(m[2]);
        const v = /^\$gameVariables\.value\((\d+)\)$/.exec(m[1].replace(/\s+/g, ''));
        if (v && num) return { key: `v${v[1]}`, val: String(Number(m[2])) };
        return { key: `s${m[1].replace(/\s+/g, '')}`, val: num ? String(Number(m[2])) : m[2].slice(1, -1) };
    }
    return null;
}

// Выборы в списке команд: индекс «Если» → { chain: { first, last, key }, val }. Выбор — подряд идущие «Если» на одном
// отступе (между ними только комментарии) с одним вопросом и 3+ разными ответами. Просматриваем все «Если», не прыгая
// через тела: вложенный выбор тоже найдётся
function selectors(cmds) {
    if (chainMemo.has(cmds)) return chainMemo.get(cmds);
    const out = new Map();
    const done = new Set();
    for (let i = 0; i < cmds.length; i++) {
        const c = cmds[i];
        if (!c || c.code !== 111 || done.has(i)) continue;
        const a = askOf(c.parameters || []);
        if (!a) continue;
        const ind = c.indent || 0;
        const run = [{ at: i, val: a.val }];
        for (let cur = i; ;) {
            let j = blockOf(cmds, cur).end + 1;
            while (cmds[j] && (cmds[j].code === 108 || cmds[j].code === 408) && (cmds[j].indent || 0) === ind) j++;
            const n = cmds[j];
            const b = n && n.code === 111 && (n.indent || 0) === ind ? askOf(n.parameters || []) : null;
            if (!b || b.key !== a.key) break;
            run.push({ at: j, val: b.val });
            cur = j;
        }
        for (const m of run) done.add(m.at);
        if (new Set(run.map((m) => m.val)).size < CHAIN_MIN) continue;
        const chain = { first: run[0].at, last: run[run.length - 1].at, key: a.key };
        for (const m of run) out.set(m.at, { chain, val: m.val });
    }
    chainMemo.set(cmds, out);
    return out;
}

// Наложения по условию: подряд идущие «Если» на одном отступе (между ними комментарии и переменные), каждое лишь кладёт
// картинку-наложение или стирает её (эффект состояния, жидкость, одежда) и стоит на флажке. Игра включает из них только те, чьё
// условие верно, а обход при неизвестном условии шёл в первую ветку с картинками — и клал на кадр все наложения разом (повязка
// и все уровни жидкости вместе). Пять и больше таких, что кладут слои на разные номера, — набор наложений: главный путь не берёт
// из него ни одного (флажок по умолчанию выключен), другие ветки вариантами тоже не идут — иначе сцену, что зовут с разных мест,
// разберёт по-разному. Меньше «Если» или одни и те же номера у них — выбор между картинками, как раньше
const OVERLAY_MIN = 5;                                 // «Если» с новым номером картинки в наборе наложений
const OVERLAY_NOT = new Set([101, 102, 105, 117, 201, 230, 241, 245, 249, 250, 301, 356, 357]);
const overlayMemo = new WeakMap();
// Кладёт ли ветка новую картинку (а не только стирает)
function showsPic(cmds, s, e) {
    for (let i = s; i < e; i++) if (cmds[i] && (cmds[i].code === 231 || (cmds[i].code === 355 && /showPicture/.test(String(cmds[i].parameters?.[0] ?? ''))))) return true;
    return false;
}
// Условие-флажок: переключатель, самопереключатель, состояние героя или скрипт из одних переключателей. У флажка по умолчанию
// «выключено»; у переменной значения нет (она выбирает одну из многих картинок, а не включает наложение)
function flagCond(p) {
    if (p[0] === 0 || p[0] === 2 || (p[0] === 4 && p[2] === 5)) return true;
    return p[0] === 12 && /^[\s!()]*(\$gameSwitches\.value\(\s*\d+\s*\)[\s!()]*(\|\||&&)?[\s!()]*)+$/.test(String(p[1] || ''));
}
// Номера, на которые «Если» кладёт картинки. Те же номера у разных «Если» — картинки одного места или наряды на выбор (кадры анимации,
// поза), а не слои друг на друге. Номер из переменной, которую ветка тут же увеличивает («$gameVariables.value(47)» и «+= 1»), у каждого «Если» свой
function overlayNumbers(cmds, i) {
    const { branches } = blockOf(cmds, i);
    const out = new Set();
    for (const [s, e] of branches) {
        for (let j = s; j < e; j++) {
            const c = cmds[j];
            if (!c) continue;
            const a = c.code === 231 ? String(c.parameters[0]) : c.code === 355 ? (/showPicture\(\s*([^,]+?)\s*,/.exec(String(c.parameters[0] ?? '')) || [])[1] : null;
            if (!a) continue;
            const v = /\$gameVariables\.value\(\s*(\d+)\s*\)/.exec(a);
            const grows = v && cmds.slice(s, e).some((x) => x && x.code === 122 && x.parameters[0] <= Number(v[1]) && Number(v[1]) <= x.parameters[1]);
            out.add(grows ? `+${i}` : a.replace(/\s+/g, ''));
        }
    }
    return out;
}
// «Если» только про картинки: условие — флажок, ничего не говорит, не зовёт и не играет, и хотя бы одна ветка кладёт картинку
function overlayIf(cmds, i) {
    const { branches, end } = blockOf(cmds, i);
    if (!flagCond(cmds[i].parameters || []) || !branches.length || !branches.some(([s, e]) => showsPic(cmds, s, e))) return false;
    for (let j = i + 1; j < end; j++) if (cmds[j] && OVERLAY_NOT.has(cmds[j].code)) return false;
    return true;
}
// Уровни: в наборе есть имена, различающиеся одной цифрой в конце (glow0, glow1, glow2: три и больше; номера в несколько цифр — разные картинки) — разом они не бывают, и кадр со всеми
// уровнями — явный брак. Наборы без такой пары (кожа, волосы, лицо, одежда по флажкам) не трогаем: там выключенный флажок
// оставлял пустой манекен, а не чистый кадр. И имена hair1, hair2, hair3 — ещё не уровни: уровень — небольшая накладка поверх
// основы (брызги, повязка), а наряд или причёска закрывают большую часть холста. Размер накладки знаем по замеру прошлой сборки
// (ctx.boxOf — доля холста под рамкой непрозрачного); картинок с замером нет — по именам, как было
const LEVEL_AREA = 0.5;
function smallLevels(ctx, stem, digits) {
    if (!ctx || !ctx.boxOf || !ctx.names) return true;
    const ends = [...digits].map((d) => `${stem}${d}`.toLowerCase());
    let big = 0;
    for (const n of ctx.names) {
        const l = String(n).toLowerCase();
        if (ends.some((x) => l.endsWith(x)) && (ctx.boxOf(n) ?? 0) > big) big = ctx.boxOf(n);
    }
    return big <= LEVEL_AREA;
}
function hasLevels(cmds, run, ctx = null) {
    const stems = new Map();
    for (const i of run) {
        for (const [s, e] of blockOf(cmds, i).branches) {
            for (let j = s; j < e; j++) {
                const c = cmds[j];
                const src = c && (c.code === 231 ? String(c.parameters[1] ?? '') : c.code === 355 && /showPicture/.test(String(c.parameters?.[0] ?? '')) ? String(c.parameters[0]) : '');
                for (const m of src.matchAll(/"([^"]*?[^\d"])(\d)"/g)) (stems.get(m[1]) || stems.set(m[1], new Set()).get(m[1])).add(m[2]);
                if (c && c.code === 231) { const m = /^(.*[^\d])(\d)$/.exec(String(c.parameters[1] ?? '')); if (m) (stems.get(m[1]) || stems.set(m[1], new Set()).get(m[1])).add(m[2]); }
            }
        }
    }
    return [...stems].some(([stem, v]) => v.size >= 3 && smallLevels(ctx, stem, v));
}
// Индексы «Если» из наборов наложений, у которых есть ветка без новой картинки (одиночное «Если» или «иначе» только стирает):
// главный путь идёт по ней. Если картинку кладут все ветки, это выбор между двумя — как было
function overlayRuns(cmds, ctx = null) {
    if (overlayMemo.has(cmds)) return overlayMemo.get(cmds);
    const out = new Set();
    const done = new Set();
    for (let i = 0; i < cmds.length; i++) {
        const c = cmds[i];
        if (!c || c.code !== 111 || done.has(i) || !overlayIf(cmds, i)) continue;
        const ind = c.indent || 0;
        const run = [i];
        for (let cur = i; ;) {
            let j = blockOf(cmds, cur).end + 1;
            while (cmds[j] && [108, 408, 121, 122].includes(cmds[j].code) && (cmds[j].indent || 0) === ind) j++;
            const n = cmds[j];
            if (!n || n.code !== 111 || (n.indent || 0) !== ind || !overlayIf(cmds, j)) break;
            run.push(j);
            cur = j;
        }
        for (const j of run) done.add(j);
        // Считаем «Если», что кладут картинку на номер, не занятый прежними: все с одним набором номеров — наряды на выбор, не слои
        const seen = new Set();
        let fresh = 0;
        for (const j of run) { const ns = [...overlayNumbers(cmds, j)]; if (ns.some((x) => !seen.has(x))) fresh++; ns.forEach((x) => seen.add(x)); }
        if (fresh < OVERLAY_MIN || !hasLevels(cmds, run, ctx)) continue;
        for (const j of run) if (blockOf(cmds, j).branches.some(([s, e]) => !showsPic(cmds, s, e)) || blockOf(cmds, j).branches.length === 1) out.add(j);
    }
    overlayMemo.set(cmds, out);
    return out;
}

// Какие общие события что-то говорят или играют: их зовёт «:event[n]» из CSV ExternMessage, и только их стоит открывать
// (портрет, пузырь, окно — картинки, их в сцену не берём). Неподвижная точка по всем событиям: без глубины и порядка вызовов.
// Лишнее в наборе стоит только шагов EXT_STEPS
const RECORDABLE = new Set([101, 102, 221, 222, 223, 224, 225, 241, 242, 245, 246, 249, 250]);
const recordables = new WeakMap();
function recordableSet(ces) {
    if (!Array.isArray(ces)) return new Set();
    if (recordables.has(ces)) return recordables.get(ces);
    const yes = new Set();
    const calls = new Map();
    ces.forEach((ce, id) => {
        const out = [];
        let direct = false;
        for (const x of ce && Array.isArray(ce.list) ? ce.list : []) {
            if (!x) continue;
            const p0 = String(x.parameters?.[0] ?? '');
            if (RECORDABLE.has(x.code) || ((x.code === 355 || x.code === 655) && /AudioManager/.test(p0)) || (x.code === 356 && /^\s*SV_/i.test(p0))
                || (x.code === 357 && (x.parameters?.[0] === 'SimpleVoice' || csvDialog(x) || galgeChoice(x)))) direct = true;
            if (x.code === 117) out.push(Number(x.parameters?.[0]));
        }
        if (direct) yes.add(id);
        calls.set(id, out);
    });
    for (let changed = true; changed;) {
        changed = false;
        for (const [id, out] of calls) if (!yes.has(id) && out.some((t) => yes.has(t))) { yes.add(id); changed = true; }
    }
    recordables.set(ces, yes);
    return yes;
}

// Кадры одного списка команд: [{ pics: [{ n, name, x, y, o, zx, zy, op, cell? }], wait, msg?, loop?, anim? }]; ces —
// общие события (для 117). wait — сколько кадр стоит на экране (паузы), msg — под ним шла реплика или выбор, loop — он
// внутри цикла («Цикл … Повторить»): так событие крутит анимацию; anim — кадр анимации плагина (PictureAnimation),
// cell — кадр из листа: { i, n, dir } (номер, сколько их, лист горизонтальный «h» или вертикальный «v»).
// ctx — какие картинки есть: { has(name), names } (имена в нижнем регистре, путь внутри img/pictures без расширения);
// без него имена с переменной и кадры-файлы плагина не разворачиваем. mentions — картинки, которые событие только
// называет (аргументы плагинов, строки скриптов): сцене они принадлежат, а куда встают на экране — не знаем
// env — только у параллельных страниц: { pars, map, ev, self, battle } у сцены (какие страницы она может включить) и
// { init, strict, passes, maxSteps, gate } у песочницы, в которой страницу прокручивают сами. Без env разбор — как был.
// where и ceOf (Map список общего события → «ce<N>») — у сцен для веток выбора: у шага choice номер c («<место>:<номер
// команды>», повтор той же команды в прогоне — «#n»), вокруг главной ветки метки opt и join; force (Map c → номер ветки) —
// на этом выборе идти по ней. Метки идут мимо пределов сценария: убрать их и номера — и сценарий прежний шаг в шаг
function runList(list, ces, ctx = null, env = null) {
    const frames = [];
    const mentions = new Set();
    // Имена картинок, что хоть раз были видны (показ или «Переместить» с непрозрачностью больше 0): показ с нулевой и без
    // проявления — предзагрузка, не показ (analyze, счёт сцен у картинки)
    const lit = new Set();
    const movies = new Map();     // ролик → крутится ли по кругу
    const wildMovies = new Set(); // ролики, которые событие назвало только с неизвестной переменной в имени («ase\v[2]» → все ase1…ase9)
    let steps = 0;
    let depthNow = 0;            // глубина общих событий у текущей команды: ролик, что включило само событие, — «свой»
    // Разворот ExternMessage (команды с ext): extSteps — их счёт обхода; sandbox >0 — идём по общему событию из «:event[n]»
    // или «:script» CSV: оно только говорит и играет, картинок и переменных сцены не трогает; extSay >0 — внутри реплики
    // из CSV; extRec — шагов сценария от них; inExt — эти шаги (вырезанное i10 возвращает счёт)
    let extSteps = 0;
    let sandbox = 0;
    let extSay = 0;
    let extRec = 0;
    const inExt = new Set();
    // «Украшения» сценария: затемнения, повторы цикла-анимации, анимация на том же экране — на своём счёте (decor), пока extra > 0
    let extra = 0;
    let decor = 0;
    const inDecor = new Set();
    const paFirst = !!(ctx && ctx.paFirst);
    const recordable = recordableSet(ces);
    const seen = new Set();
    // kids — картинки, привязанные к другой (плагин advanced_pictures у Seven Keys): уходят вместе с ней
    // movie — ролик, приготовленный для ближайшей картинки без имени ({ f, loop, vol, … }); mvRaw — имя из MP_SET_MOVIE
    // по-старому (его берёт любая следующая картинка: так считаем ролики-петли для альбомов, как раньше); vids — ролики
    // не на картинках: PKD_VPlayer «v<id>», «Показать видео» «m»
    // comp — «склеенные» картинки (DarkPlasma_ComposePicture): номер базовой → слои с именами, где «\v[n]» не раскрыты:
    // плагин читает переменные заново каждый кадр, и смена лица в сцене — обычная команда «Переменная». Раскрываем при
    // снимке кадра (withComp), не при команде
    // par — идущие параллельные страницы, stuck — картинки выключенных (стоят, пока сцена не положит свою), primed — те из
    // них, что стоят над такой же картинкой сцены, gone — номера, которые сцена трогала с прошлой паузы
    const init = env && env.init;
    let st = { pics: new Map(), kids: new Map(), vars: new Map(init ? init.vars : []), nums: new Set(init ? [...init.vars].filter(([, v]) => typeof v === 'number').map(([n]) => n) : []), sw: new Map(init ? init.sw : []), self: new Map(init && init.self ? init.self : []), js: new Map(), names: new Map(), rnd: new Map(), pa: null, movie: null, mvRaw: null, vids: new Map(), loops: 0, echo: null, alt: false, paSounds: {}, paSoundAt: 0, fadeColor: null, par: new Map(), stuck: new Map(), primed: new Set(), gone: new Set(), sp: new Map(), spHost: new Map(), spGone: new Map(), comp: new Map(), hand: new Map(), cam: camStart(env) };
    let altFrames = 0;
    let animFrames = 0;
    let codeMirror = 0;          // слоёв системы CG из кода с отрицательным масштабом (зеркальных), что не положили в кадр
    // Параллельные страницы (env.pars): какие включила сцена. Песочница (env.passes) — проходы одной такой страницы;
    // страницы в ней не вложены (pars там нет). strict — страница с репликой, выбором или неизвестным условием не петля
    const maxSteps = (env && env.maxSteps) || MAX_STEPS;
    const pars = env && env.pars && ctx ? env.pars : null;
    let mapAt = env && env.map !== undefined && env.map !== null ? env.map : null;
    let parRuns = 0;
    let parScript = 0;
    let parCount = 0;
    const parClips = [];
    const parOf = new Map();      // кадр альбома → { o: [экраны со страницами], plain }
    const cycles = ctx ? (ctx.parCycles = ctx.parCycles || new Map()) : new Map();
    const strict = !!(env && env.strict);
    let unsure = false;
    let halt = false;             // песочница: страница выключила своё условие — дальше она не идёт
    let trapped = false;          // песочница: страница дошла до цикла без выхода и дальше него не идёт (метка cyc)
    let ending = false;           // последний снимок сцены: страница, включённая в самом конце, — уже не её экран
    // Сценарий для плеера галереи: что игрок видит и слышит по порядку на главном пути (варианты веток и повторы цикла
    // не пишем — это одна и та же сцена, а не вторая). Картинки — состояниями экрана, склейку в готовые кадры делает analyze
    const scenario = [];
    let quiet = 0;               // >0 — повтор цикла: его шаги уже записаны первым проходом
    let lastPics = '';
    let lastCam = '';            // camKey камеры последнего записанного экрана
    // Последний записанный шаг экрана (pics или anim): шли кадры анимации, а сцена стёрла всё — экран пишем пустым, иначе плеер
    // крутил бы петлю дальше. Шаг ищем в scenario: откат повтора цикла (scenario.length = …) его выбрасывает, вырезка звуков ветки
    // (cut) сдвигает места. animPics — картинки (номер и имя), которые в кадрах этой анимации меняются: сама анимация (клетка
    // листа, кадр петли); ничего не меняется — все видимые. animStill — неподвижные во всех кадрах (основа, рамка поверх экрана)
    let screenStep = null;
    let animPics = null;
    let animStill = null;
    const picKey = (v) => `${v.n}|${String(v.name).toLowerCase()}`;
    const animOn = () => !!screenStep && screenStep.k === 'anim' && scenario.lastIndexOf(screenStep) >= 0;
    const screenRec = () => {
        screenStep = scenario[scenario.length - 1];
        animPics = animStill = null;
        if (!screenStep || screenStep.k !== 'anim' || !Array.isArray(screenStep.cells)) return;
        const cells = screenStep.cells.map((cell) => (cell || []).filter(Boolean));
        const views = new Map();
        cells.forEach((cell, i) => { for (const v of cell) (views.get(v.n) || views.set(v.n, new Array(cells.length).fill('')).get(v.n))[i] = JSON.stringify(v); });
        const moving = new Set([...views].filter(([, m]) => new Set(m).size > 1).map(([n]) => n));
        const seen = cells.flat().filter((v) => Number(v.op ?? 255) > 0);
        animPics = new Set(seen.filter((v) => !moving.size || moving.has(v.n)).map(picKey));
        animStill = new Set(seen.filter((v) => moving.size && !moving.has(v.n)).map(picKey));
    };
    // Анимации на экране больше нет: ни одной её картинки не видно (стёрли или погасили до нуля — Move Picture к 0 перед
    // стиранием), и другого рисунка (CG, слоя, анимации, фона) сцена вместо неё не показала: такой рисунок склейка может и не
    // сложить, но экран в игре не пуст. Портреты, интерфейс и то, что неподвижно стояло во всех кадрах (рамка), — не в счёт.
    // Картинка анимации ещё видна (последний кадр отдельной картинкой, слои без основы под ней) — петля играет дальше
    const ART = new Set(['cg', 'layer', 'animation', 'backdrop']);
    const animGone = (pics) => animOn() && !!animPics && !pics.some((v) => Number(v.op ?? 255) > 0
        && (animPics.has(picKey(v)) || (!animStill.has(picKey(v)) && !!ctx && !!ctx.kind && ART.has(ctx.kind(v.name)))));
    // Камера к шагу экрана — только у камеры с картой (без неё пола нет, шаги прежние)
    const camOf = () => (st.cam && st.cam.map != null ? { cam: st.cam } : {});
    // Ролики: шаги vid и vwait — на своём счёте (side; inSide — они, для возврата счёта), lastVids — что записали в последний раз.
    // blank — была картинка-ролик MV, которая раньше считалась картинкой «» (группы считаем как раньше)
    let lastVids = '[]';
    let side = 0;
    const inSide = new Set();
    let blank = false;
    const BREAK = 1;
    // Имена и броски (st.names, st.rnd) читает только сценарий, обход веток их не видит. rolls — какой по счёту бросок
    // этой команды; heard/pend — выбор → что слышали в нём и что ждёт вырезания; cuts — вырезанное (для возврата);
    // blind — сколько раз открыть общее событие не смогли: что в нём, не знаем
    const rolls = new Map();
    const heard = new Map();
    const pend = new Map();
    // Выбор по неизвестной переменной (цепочка «Если» с 3+ значениями): что каждая ветка кладёт в номер картинки.
    // Стек — какая ветка сейчас идёт; карта — цепочка → номер → [{ветка, имя}]
    const arms = [];
    const armShows = new Map();
    const chainDone = new Set();
    const cuts = [];
    let refused = 0;
    let blind = 0;
    // forced — сколько веток, выбранных за игрока (env.force), открыто сейчас; jumps — переходов к метке в них (JUMP_MAX)
    let forced = 0;
    let jumps = 0;
    // Ветки выбора (env.where): occ — сколько раз команду выбора уже записали в этом прогоне, marks/inMark — метки opt и
    // join (их счёт не идёт в предел шагов), choiceAt — номер выбора → ветки команды (дешёвая проверка копий в analyze)
    const where = env && env.where ? env.where : null;
    const occ = new Map();
    let marks = 0;
    const inMark = new Set();
    const choiceAt = new Map();
    const putMark = (x) => { scenario.push(x); inMark.add(x); marks++; };
    const has = (n) => !ctx || ctx.has(String(n).toLowerCase());
    // «\V[n]» в имени: известная переменная — её значением, неизвестная — WILD
    const fill = (raw) => String(raw ?? '').replace(/\\v\[(\d+)\]/gi, (m, n) => (st.vars.has(Number(n)) ? String(st.vars.get(Number(n))) : WILD));
    // Имя с неизвестной частью — все подходящие файлы (их немного), иначе не гадаем
    const resolve = (raw) => {
        const name = fill(raw);
        if (!name.includes(WILD)) return name ? { name } : null;
        if (!ctx || !ctx.names) return null;
        const hits = matching(ctx, 'pic', name.toLowerCase(), ctx.names, 3);
        return hits.length && hits.length <= ALT_MAX ? { name: hits[0], ...(hits.length > 1 ? { alts: hits } : {}) } : null;
    };
    // Имя кадра i у анимации из файлов — по правилу плагина игры (ctx.paCells, galleryPaCells): стандартно имя без последних
    // цифр (по числу цифр в количестве кадров) и номер; null — кадр и есть показанная картинка. Переделка, что берёт все кадры
    // из своей папки, — и нулевой оттуда
    const cellName = (p, i) => cellFile(ctx && ctx.paCells, p.name, p.anim.cells, i || 0);
    // Есть ли что рисовать: показанная картинка или (все кадры из папки плагина) её нулевой кадр
    const drawn = (p) => has(p.name) || (!!p.anim && p.anim.dir === 'n' && !!cellName(p, 0) && has(cellName(p, 0)));
    const view = (n, p, cell = p.cell) => {
        const { name, x, y, o, zx, zy, op } = p;
        const out = { n, name, x, y, o, zx, zy, op };
        // Последовательность Drill (drillPlay) в неподвижном кадре (ячейки нет) — сама картинка, как её показала игра: кадр тот же,
        // что и без последовательности (оценки распознавания по хэшу слоёв остаются при нём). Кадры последовательности — в шагах
        // анимации; картинки-основы нет в игре (пустое имя) — первый кадр
        if (p.anim && p.anim.dir === 'drill' && cell === undefined && has(name)) return out;
        if (p.anim) {
            const i = cell || 0;
            // seq — кадры-файлы («連番»): листа нет, но это кадры анимации, а не портрет, хоть файлы и «портретного» размера
            // (Juniper Hollow: 715–1010×720). У последовательности Drill кадры — свои файлы по списку (drillPlay)
            if (p.anim.dir === 'drill') { out.seq = true; out.name = p.anim.names[i] || p.anim.names[0]; } else if (p.anim.dir === 'n') { out.seq = true; const c = cellName(p, i); if (c && has(c)) out.name = c; } else out.cell = { i, n: p.anim.cells, dir: p.anim.dir };
        }
        return out;
    };
    // Ролик на картинке — не картинка: в кадры альбома и склейку не идёт (его слой — шаг vid)
    // Слои склеенной картинки встают сразу над своей базой и ложатся на её место (смещение, масштаб и прозрачность базы
    // перемножаются с их собственными). Номер n у картинки один, а слоёв несколько, и дальше n — ключ (параллельные
    // страницы, ячейки анимации, склейка по номеру): слою даём свой дробный номер n + (i+1)/1000, он же держит порядок.
    // Имя, которого пока нет (переменная не задана, пустое, «папка/»), слой не рисует — как в игре
    const withComp = (list) => list.flatMap((v) => {
        const kids = st.comp.get(v.n);
        if (!kids || !kids.length) return [v];
        const out = [v];
        kids.forEach((k, i) => {
            const r = resolve(k.raw);
            if (!r || !r.name || /\/$/.test(r.name) || !has(r.name)) return;
            out.push({ n: Math.round((v.n + (i + 1) / 1000) * 1000) / 1000, name: r.name, x: v.x + k.x, y: v.y + k.y, o: v.o, zx: v.zx * k.zx / 100, zy: v.zy * k.zy / 100, op: Math.round(v.op * k.op / 255) });
        });
        return out;
    });
    // Привязанные картинки (advanced_pictures, attachChildren): прозрачность — их собственная, умноженная на родительскую, как в плагине.
    // Лицо и волосы позы, чья основа ещё прозрачна (Seven Keys: Base_1 с прозрачностью 0 ждёт перехода), не видны — иначе на
    // склейке две головы
    const inherit = (v) => {
        if (!st.kids.size) return v;
        let op = Number(v.op ?? 255);
        let n = v.n;
        for (let d = 0; d < 8 && op > 0; d++) {
            const up = [...st.kids].find(([, kids]) => kids.includes(n));
            if (!up) break;
            const parent = st.pics.get(up[0]);
            op = parent ? (op * Number(parent.op ?? 255)) / 255 : 0;
            n = up[0];
        }
        op = Math.round(op);
        return op === Number(v.op ?? 255) ? v : { ...v, op };
    };
    const current = () => withComp([...st.pics.entries()].filter(([, p]) => !p.movie).sort((a, b) => a[0] - b[0]).map(([n, p]) => inherit(view(n, p))));
    // Экран для сценария: как кадр альбома, но анимация без цикла, что доиграла, стоит на своём последнем кадре
    const screen = () => withComp([...st.pics.entries()].filter(([, p]) => !p.movie).sort((a, b) => a[0] - b[0]).map(([n, p]) => inherit(view(n, p, !isLoop(p) && p.anim && p.anim.endCell !== undefined ? p.anim.endCell : p.cell))));
    const hasPics = () => { for (const p of st.pics.values()) if (!p.movie) return true; return false; };
    // Ролики экрана снизу вверх: PKD «под картинками», ролики на картинках по номерам, PKD поверх, «Показать видео».
    // Прозрачный (ноль) ролик не рисуется, приготовленный (pre) — тоже
    const vidsNow = () => {
        const low = [];
        const mid = [];
        const high = [];
        for (const [n, p] of [...st.pics.entries()].sort((a, b) => a[0] - b[0])) {
            const m = p.movie;
            if (!m || !m.f || m.pre || Number(p.op ?? 255) <= 0) continue;
            mid.push({ s: `p${n}`, f: m.f, loop: !!m.loop, x: Number(p.x) || 0, y: Number(p.y) || 0, o: p.o ? 1 : 0, zx: Number(p.zx ?? 100), zy: Number(p.zy ?? 100), op: Number(p.op ?? 255),
                ...(Number.isFinite(m.vol) && m.vol !== 100 ? { vol: m.vol } : {}), ...(Number.isFinite(m.rate) && m.rate > 0 && m.rate !== 100 ? { rate: m.rate } : {}),
                ...(m.b ? { b: m.b } : {}), ...(m.pause ? { pause: true } : {}), ...(!m.loop && ctx && ctx.keepEnd ? { keep: true } : {}), ...(m.own ? { own: true } : {}) });
        }
        for (const [s, v] of st.vids) if (s !== 'm') (v.low ? low : high).push({ s, ...v });
        const top = st.vids.has('m') ? [{ s: 'm', ...st.vids.get('m') }] : [];
        return [...low, ...mid, ...high, ...top].slice(-VID_MAX);
    };
    // --- Параллельные страницы на экране. Картинки сцены (st.pics) страница не трогает: кадры альбома, раскадровка и
    // всё, что из них считается, — как без неё. Её картинки — поверх: rest — кадр, на котором страница стоит между
    // анимациями (петля — первый, «один раз» — последний: так она и остаётся)
    const rest = (pr) => (pr.cyc.once ? pr.cyc.frames.length - 1 : 0);
    // own — экран сцены (список картинок), at — Map(страница → номер её кадра); без них — страницы на кадре rest
    const withPar = (own, at = null) => {
        if (!st.par.size && !st.stuck.size) return own;
        const m = new Map(own.map((v) => [v.n, v]));
        for (const [n, v] of st.stuck) m.set(n, { ...v, par: true });
        for (const pr of st.par.values()) {
            if (pr.done || (ending && !pr.ran)) continue;
            const f = pr.cyc.frames[at && at.has(pr) ? at.get(pr) : rest(pr)];
            if (f) for (const v of f.pics) m.set(v.n, { ...v, par: true });
        }
        return [...m.values()].sort((a, b) => a.n - b.n);
    };
    const screenPar = () => withPar(screen());
    const parShown = () => st.stuck.size > 0 || [...st.par.values()].some((pr) => !pr.done && !(ending && !pr.ran) && pr.cyc.frames.length > 0);
    // Снимок для альбома: картинки сцены, поверх — оставшиеся от выключенных страниц и кадр идущих. Картинка сцены, которая
    // сама — кадр этой страницы (сцена показала первый кадр петли), остаётся: какой кадр петли под репликой, не знаем.
    // one/k — клип страницы: она на кадре k, и её кадры идут поверх и своей картинки. hides — под страницей скрылась
    // картинка самой сцены: её кадр тоже остаётся в альбоме
    const overlay = (one = null, k = 0) => {
        if (!st.par.size && !st.stuck.size) return null;
        const m = new Map(current().map((v) => [v.n, v]));
        let par = false;
        let hides = false;
        const put = (v, pr) => {
            const own = st.pics.get(v.n);
            const mine = own && pr && pr.names.has(`${v.n}:${own.name}`);
            if (mine && pr !== one) return;
            if (own && !mine && Number(own.op ?? 255) > 0 && has(own.name)) hides = true;
            m.set(v.n, { ...v, par: true });
            par = true;
        };
        // Оставшаяся картинка поверх картинки сцены, которая сама кадр той страницы (primed), — в альбоме картинка сцены
        for (const [n, v] of st.stuck) if (!st.primed.has(n)) put(v, null);
        for (const pr of st.par.values()) {
            if (pr.done && pr !== one) continue;
            const f = pr.cyc.frames[pr === one ? k : rest(pr)];
            if (f) for (const v of f.pics) put(v, pr);
        }
        return par ? { pics: [...m.values()].sort((a, b) => a.n - b.n), hides } : null;
    };
    // Ветки выбора (selectors): armNow — номер ветки, под которой идут кадры (0 — вне выбора), armBase — сколько кадров сцены было
    // до неё. Предел MAX_FRAMES считается с этого места: после выбора на 12 веток последние не теряются. Без выбора оба — 0 и
    // счёт прежний
    let armNow = 0;
    let armBase = 0;
    let armIds = 0;
    // armTalk — в ветке уже есть реплика: это сцена, а не раскадровка анимации, и свой запас кадров ей не нужен
    // (CG-сцены с ветками режутся по MAX_FRAMES, как раньше)
    let armTalk = false;
    const count = () => { const n = frames.length - animFrames; return n >= ARM_FRAMES ? MAX_FRAMES : armTalk ? n : n - armBase; };
    const push = (cur, wait, msg, extra = {}) => {
        if (sandbox || (extra.anim ? animFrames >= ANIM_FRAMES : count() >= MAX_FRAMES)) return null;
        if (armNow && msg) armTalk = true;
        const last = frames[frames.length - 1];
        // Та же картинка, что стояла под репликой, а теперь — пауза (цикл анимации начинается с неё): новый кадр,
        // иначе первый кадр анимации считался бы кадром разговора
        // Реплика после пауз — уже за концом анимации (последний её кадр так и остаётся кадром анимации)
        // Камера кадры не делит: тот же экран под другой картой или тоном — тот же кадр, как и прежде (число кадров решает, разговор
        // это или сцена, и где сцена упирается в MAX_FRAMES; лишние кадры уводили разговор из «Диалогов» и обрывали сценарий).
        // Пол у кадра — по первой камере, под которую его можно рисовать: кадр, снятый в темноте (221) или сразу после переноса,
        // с появлением экрана берёт новую камеру — в темноте игрок кадра не видел. Смену комнаты под той же фигурой плеер видит
        // по шагам сценария (метка cam)
        if (last && !extra.anim && !last.anim && (last.arm || 0) === armNow && !!last.alt === !!st.alt && samePics(last.pics, cur) && !(last.msg && !msg && wait > 0)) {
            last.wait += wait;
            if (msg && !last.wait) last.msg = true;
            if (!floorCam(last.cam) && floorCam(st.cam)) last.cam = st.cam;
            return last;
        }
        if (st.alt && ++altFrames > ALT_FRAMES) return null;
        if (extra.anim) animFrames++;
        frames.push({ pics: cur, wait, ...(msg ? { msg: true } : {}), ...(st.loops ? { loop: true } : {}), ...(st.alt ? { alt: true } : {}), ...(st.cam ? { cam: st.cam } : {}), ...(armNow ? { arm: armNow } : {}), ...extra });
        return frames[frames.length - 1];
    };
    // fork — кадр на развилке (конец ветки «Если»/выбора): реплики под ним нет, и анимации с вариантами имени он не
    // разворачивает — это сделает настоящая пауза или реплика
    // refused — шаги, которым не хватило места в сценарии: пока что-то отказано, вырезать «лишнее» нельзя — образовалась бы дыра
    // Шаги от разворота ExternMessage — на своём счёте (EXT_SCRIPT), «украшения» (extra > 0) — на своём (DECOR_MAX),
    // остальные считаются без них: ни то ни другое реплику из сценария не вытеснит. Ответ — записали ли шаг
    const rec = (step, aside = false) => {
        if (st.alt || quiet) return false;
        // Spine и Live2D — по виду шага, раньше всего: свой предел, реплики из-за него не уходят
        if (isRig(step)) {
            if (spineN >= SPINE_STEPS) { refused++; return false; }
            spineN++;
            scenario.push(step);
            return true;
        }
        // Ролики (vid, vwait) — по виду шага, раньше контекста: свой предел, реплики из-за них не уходят
        if (aside) {
            if (side >= VID_STEPS) { refused++; return false; }
            side++;
            inSide.add(step);
        } else if (sandbox > 0 || extSay > 0) {
            if (extRec >= EXT_SCRIPT) { refused++; return false; }
            extRec++;
            inExt.add(step);
        } else if (extra > 0) {
            if (decor >= DECOR_MAX) { refused++; return false; }
            decor++;
            inDecor.add(step);
        } else if (scenario.length - extRec - decor - side - spineN - marks >= SCRIPT_STEPS) { refused++; return false; }
        scenario.push(step);
        return true;
    };
    // --- Spine в сценарии. Слои (st.sp: «p<номер>» — PictureSpine на картинке, «kd:<имя>» — PKD) и картинки-носители (st.spHost)
    // живут рядом с картинками, но кадров и упоминаний не трогают: ни альбомы, ни обрезки от них не зависят. Любой сбой
    // выключает Spine только в этом событии (spineDead). Модели Live2D (ctx.l2d) идут теми же слоями: у слоя l2 = true
    const hasSpines = !!(ctx && ctx.spines && ctx.spines.length);
    const l2dOn = !!(ctx && ctx.l2d && ctx.l2d.length);
    const spiny = hasSpines || l2dOn;
    const lastSpine = new Map();  // слой → что записали в последний раз
    let tick = 0;                 // номер команды анимации на весь разбор: новый набор не повторит прежний (s, t)
    let spineDead = false;
    const forks = [];             // открытые развилки (ветка «Если» с неизвестным условием, выбор, бой), у каждой свой номер
    let forkN = 0;
    const ownSpine = new Set();   // наборы, что событие создало само (не общим событием)
    const rigKind = new Map();    // слой → вид его шагов (spine или l2d): шаг off — того же вида
    const offStep = new Map();    // слой → шаг off, который можно отменить, если слой вернётся (back)
    const offKey = new Map();
    let spineN = 0;
    const norm = (x) => String(x ?? '').replace(/\s+/g, '');
    const r3 = (v) => Math.round(v * 1000) / 1000;
    const copyLayer = (l) => ({ ...l, a: [...l.a], skin: [...l.skin], sc: [...l.sc], off: [...l.off], ...(l.ats ? { ats: [...l.ats] } : {}) });
    // Слой убрали: помним его вместе с развилкой, в которой это случилось
    const dropLayer = (id) => {
        const l = st.sp.get(id);
        if (!l) return;
        const h = l.pic !== undefined ? st.spHost.get(l.pic) : null;
        st.spGone.set(id, { l: copyLayer(l), h: h ? { ...h } : null, fork: forks.length ? forks[forks.length - 1] : 0 });
        st.sp.delete(id);
    };
    // Исключающие друг друга ветки идут подряд: «убрали» в закрытой ветке с неизвестным условием отменяет следующий вызов
    // того же слоя — игра в обе ветки разом не попадает. Убранное на верхнем уровне или в ещё открытой ветке не возвращаем
    const back = (id) => {
        const g = st.spGone.get(id);
        if (!g || !g.fork || forks.includes(g.fork) || !g.l.set) return null;
        const l = copyLayer(g.l);
        st.sp.set(id, l);
        st.spGone.delete(id);
        if (l.pic !== undefined && g.h && !st.spHost.has(l.pic)) st.spHost.set(l.pic, { ...g.h });
        const off = offStep.get(id);
        if (off) { off.drop = true; offStep.delete(id); lastSpine.set(id, offKey.get(id)); }
        return l;
    };
    const hostShow = (n, x, y, zx, zy, op) => {
        if (!spiny) return;
        st.spHost.set(n, { x, y, zx: Number(zx ?? 100), zy: Number(zy ?? 100), op: Number(op ?? 255) });
        // Новая картинка — новый Game_Picture, скелета на нём нет
        st.sp.delete(`p${n}`);
        st.spGone.delete(`p${n}`);
    };
    const hostErase = (n) => { if (!spiny) return; st.spHost.delete(n); dropLayer(`p${n}`); };
    const hostMove = (n, x, y, zx, zy, op) => {
        const h = st.spHost.get(n);
        if (!h) return;
        if (x !== undefined) { h.x = x; h.y = y; }
        h.zx = Number(zx ?? h.zx); h.zy = Number(zy ?? h.zy); h.op = Number(op ?? h.op);
    };
    // Номер картинки — выражение, которого не знаем (переменная после не открытого события), но то же, что у слоя, — это он
    const byRef = (text, l2 = false) => { for (const l of st.sp.values()) if (l.pic !== undefined && !l.l2 === !l2 && l.ref && l.ref === norm(text)) return l.pic; return undefined; };
    // Набор по имени из события («dance03», «dance03/dance03», «chapter1_scene1») — только из найденных findSpines;
    // одно имя у двух наборов — не гадаем
    const spineSet = (raw) => {
        if (!hasSpines || typeof raw !== 'string' || raw.includes(WILD)) return null;
        const name = raw.trim().toLowerCase().replace(/\.json$/, '');
        if (!name) return null;
        const base = name.split('/').pop();
        const hits = ctx.spines.filter((rel) => rel.toLowerCase().endsWith(`/${name}.json`) || rel.toLowerCase() === `${name}.json`);
        const exact = hits.filter((rel) => rel.toLowerCase().endsWith(`/${base}/${base}.json`));
        return exact.length === 1 ? exact[0] : hits.length === 1 ? hits[0] : null;
    };
    const newLayer = (set) => ({ set, a: [], loop: true, t: 0, q: false, skin: [], ts: 1, x: 0, y: 0, sc: [1, 1], off: [0, 0], op: 255, hide: false });
    // Что видит плеер: положение в пикселях игры (у PictureSpine — от места картинки-носителя), прозрачность, скрытость.
    // Live2D: e — выражение; c — положение (x, y) это центр модели (Live2DInterfaceMZ), а не левый верхний угол холста
    // (PictureLive2D); d — кадров игры, за которые модель едет на это место; прозрачность слоя (setColor) множится на картинки
    const spineView = (l) => {
        const h = l.pic !== undefined ? st.spHost.get(l.pic) : null;
        let at = null;
        if (l.pic !== undefined) { if (h) at = [h.x + l.off[0] * h.zx / 100, h.y + l.off[1] * h.zy / 100, h.zx / 100 * l.sc[0], h.zy / 100 * l.sc[1]]; }
        else at = [l.x, l.y, l.sc[0], l.sc[1]];
        if (at && !at.every(Number.isFinite)) at = null;
        let op = l.pic !== undefined ? (h ? h.op : 255) : l.op;
        if (l.l2 && Number.isFinite(op)) op = Math.round(op * (l.col ?? 1));
        return { s: l.set, a: l.a, loop: l.loop, t: l.t, ...(l.q ? { q: true } : {}), ...(l.ats ? { ats: l.ats } : {}), ...(l.skin.length ? { skin: l.skin } : {}), ...(l.ts !== 1 ? { ts: l.ts } : {}),
            ...(at ? { at: at.map(r3) } : {}), ...(Number.isFinite(op) && op !== 255 ? { op } : {}), ...(l.hide ? { hide: true } : {}),
            ...(l.l2 && l.exp ? { e: l.exp } : {}), ...(l.l2 && l.pic === undefined && at ? { c: 1 } : {}), ...(l.d ? { d: l.d } : {}) };
    };
    // Слой на экране: набор есть и не спрятан (модель Live2DInterfaceMZ после hide живёт, но не показана)
    const alive = (l) => !!(l && l.set && l.shown !== false);
    // Слои, что изменились с прошлой записи, — шагами; ушедшие — off. Зовёт note() после экрана и роликов
    const noteSpine = () => {
        for (const [id, l] of st.sp) {
            if (!alive(l)) continue;
            const v = spineView(l);
            // Переезд за d кадров — часть шага, а не состояния: тот же слой на том же месте новым шагом не становится
            const key = JSON.stringify({ ...v, d: 0 });
            if (lastSpine.get(id) === key) continue;
            lastSpine.set(id, key);
            rigKind.set(id, l.l2 ? 'l2d' : 'spine');
            if (rec({ k: rigKind.get(id), id, ...v })) offStep.delete(id);
        }
        for (const l of st.sp.values()) { l.fresh = false; if (l.l2) l.d = 0; }
        for (const id of [...lastSpine.keys()]) if (!alive(st.sp.get(id))) {
            const step = { k: rigKind.get(id) || 'spine', id, off: true };
            offKey.set(id, lastSpine.get(id));
            lastSpine.delete(id);
            if (rec(step)) offStep.set(id, step);
        }
    };
    // --- Анимация плагина PictureAnimation в сценарии: время считаем как сам плагин. Шаг кадра длится «ожидание + плавная
    // смена» (D); в цикле кадры идут по кругу (период L·D), без цикла — до последнего (или обратно к первому, если в плагине
    // включено «вернуться к первому кадру» — paFirst) и там стоят
    const isLoop = (p) => !!(p.anim && p.anim.loop && !p.anim.soft);
    // Движется ли картинка: показана, видна, основа на месте (без неё плагин ничего не рисует), цикл — всегда, остальные —
    // пока не рассказаны
    const moving = (p) => !!(p.anim && p.anim.started && !p.anim.frozen && Number(p.op ?? 255) > 0 && drawn(p) && (isLoop(p) || !p.anim.told));
    // Картинка закрывает экран: плотная CG (без прозрачных мест) на своём месте, без сдвига, уменьшения и прозрачности (как основа
    // склейки, composeFrames). Анимация номером ниже под ней не видна: ни шага сценария на каждую смену такой CG (петля дракона
    // под кадрами 0h0_1 — шаг из 60 одинаковых экранов на каждый), ни кадров альбома, пока её не откроют. Плотность — только
    // известная (ctx.solid: нет прозрачности или замер ≥ 90 %): незамеренная рамка карты с окном («mapBG» у Moonlit Library) петлю под
    // собой не прячет
    const dense = (n) => (ctx.solid ? ctx.solid(n) : !(ctx.partial && ctx.partial(n)));
    const coversScreen = (p) => !!(ctx && ctx.kind) && !p.anim && !p.movie && ctx.kind(p.name) === 'cg' && dense(p.name) && !p.o
        && (Number(p.x) || 0) <= 0 && (Number(p.y) || 0) <= 0 && Number(p.zx ?? 100) >= 100 && Number(p.zy ?? 100) >= 100 && Number(p.op ?? 255) >= 255;
    const covered = (n) => { for (const [m, q] of st.pics) if (m > n && coversScreen(q)) return true; return false; };
    const stepLen = (p) => Math.max(1, p.anim.wait + (p.anim.fade || 0));
    const shiftsOf = (p) => (paFirst ? p.anim.order.length : p.anim.order.length - 1);
    // Сколько кадров игры ждать конца анимации: «Дождаться» и «ждать» в команде START
    const animSpan = (p) => (isLoop(p) ? p.anim.order.length : shiftsOf(p) + 1) * stepLen(p);
    const gcd = (a, b) => (b ? gcd(b, a % b) : a);
    // Кадры-файлы, которых нет в игре, плагин не нарисует: картинка стоит на последнем существующем кадре
    const cellOrder = (p) => {
        const ord = p.anim.order;
        const ok = (c) => p.anim.dir !== 'n' || !cellName(p, c) || has(cellName(p, c));
        return ord.map((c, j) => {
            if (ok(c)) return c;
            for (let k = 1; k < ord.length; k++) { const q = ord[(j - k + ord.length) % ord.length]; if (ok(q)) return q; }
            return 0;
        });
    };
    // Анимация(и) на экране одним шагом сценария. Ответ — { cells, d, loop, r?, x?, s?, par? } или null (кадров меньше двух).
    // Дорожки на одной оси времени: картинки с анимацией плагина (mv) и параллельные страницы (prs). Страница-петля — круг,
    // как петля плагина; «один раз» (выключила своё условие сама) — вступление, потом стоит на последнем кадре
    let lastPar = 0;
    const timeline = () => {
        const mv = [...st.pics.entries()].sort((a, b) => a[0] - b[0]).filter(([n, p]) => moving(p) && !covered(n));
        // Петли страниц — на каждый новый экран, «один раз» — пока не рассказаны; сверх предела на сцену — без дорожек
        const prs = !ending && parScript < PAR_SCRIPT ? [...st.par.values()].filter((pr) => pr.cyc.frames.length >= 2 && !pr.done && !(pr.cyc.once && pr.told)) : [];
        lastPar = 0;
        for (const [, p] of mv) p.anim.told = true;
        for (const pr of prs) pr.told = true;
        if (!mv.length && !prs.length) return null;
        const xs = [...mv.map(([n, p]) => {
            const L = p.anim.order.length;
            const D = stepLen(p);
            const loop = isLoop(p);
            const changes = loop ? 0 : shiftsOf(p);
            return { n, p, L, D, loop, changes, E: changes * D, res: cellOrder(p), period: L * D };
        }), ...prs.map((pr) => {
            const c = pr.cyc;
            return { page: pr, loop: !c.once, D: c.frames[c.frames.length - 1].d, E: c.once ? c.at[c.at.length - 1] : 0, period: c.len };
        })];
        const loops = xs.filter((x) => x.loop);
        const H = Math.max(0, ...xs.filter((x) => !x.loop).map((x) => x.E));
        // Кадр страницы к мигу t: петля — по кругу, «один раз» — до последнего, и стоит
        const posAt = (x, t) => {
            if (x.page) {
                const c = x.page.cyc;
                const u = c.once ? t : t % c.len;
                let k = 0;
                while (k < c.frames.length - 1 && u >= c.at[k + 1]) k++;
                return k;
            }
            const k = Math.floor(t / x.D);
            return x.loop ? k % x.L : Math.min(k, x.changes) % x.L;
        };
        // Моменты смен кадров в [from, to) у выбранных картинок (и сам from)
        // Анимация без цикла после своего конца не меняется
        const changesIn = (list, from, to) => {
            const out = new Set([from]);
            for (const x of list) {
                if (x.page) {
                    const c = x.page.cyc;
                    if (c.once) { for (const t of c.at) if (t >= from && t < to) out.add(t); continue; }
                    for (let j = Math.floor(from / c.len); j * c.len < to && out.size < ANIM_STEP * 20; j++) for (const a of c.at) if (j * c.len + a >= from && j * c.len + a < to) out.add(j * c.len + a);
                    continue;
                }
                for (let t = Math.ceil(from / x.D) * x.D; t < to && (x.loop || t <= x.E) && out.size < ANIM_STEP * 20; t += x.D) out.add(t);
            }
            return [...out].sort((a, b) => a - b);
        };
        let T = 0;
        if (loops.length) {
            const periods = loops.map((x) => x.period);
            const introN = H > 0 ? changesIn(xs, 0, H).length : 0;
            const fits = (len) => changesIn(loops, H, H + len).length <= ANIM_STEP - Math.min(introN, 60);
            const longest = Math.max(...periods);
            let lcm = 1;
            for (const q of periods) { lcm = (lcm / gcd(lcm, q)) * q; if (lcm > ANIM_LCM) break; }
            if (lcm <= ANIM_LCM && fits(lcm)) T = lcm;
            else {
                let best = 0;
                for (let len = longest; len <= ANIM_LCM; len += longest) {
                    const n = periods.filter((q) => len % q === 0).length;
                    if (n > best && fits(len)) { best = n; T = len; }
                }
                if (!T) T = longest;
            }
        }
        // Выборка по сетке: кадров больше, чем влезает, — привязываем моменты к каждому g-му кадру игры
        const sample = (times, base, room) => {
            if (times.length <= room) return times;
            for (let g = 2; ; g++) {
                const snapped = [...new Set(times.map((t) => base + Math.floor((t - base) / g) * g))];
                if (snapped.length <= room || g > 600) return snapped;
            }
        };
        let intro = H > 0 || !loops.length ? changesIn(xs, 0, loops.length ? H : H + 1) : [];
        let cycle = loops.length ? changesIn(loops, H, H + T) : [];
        if (intro.length + cycle.length > ANIM_STEP) {
            cycle = sample(cycle, H, Math.max(1, ANIM_STEP - Math.min(intro.length, 60)));
            intro = sample(intro, 0, Math.max(1, ANIM_STEP - cycle.length));
        }
        const times = [...intro, ...cycle];
        // У страницы вместо кадра-ячейки — номер её кадра; sg — что видно (равные по виду кадры разных страниц склеиваются)
        const cellsAt = (t) => xs.map((x) => (x.page ? posAt(x, t) : x.res[posAt(x, t)]));
        const frames = [];
        times.forEach((t, j) => {
            const nextT = j + 1 < times.length ? times[j + 1] : loops.length ? H + T : t + Math.min(...xs.map((x) => x.D));
            const v = cellsAt(t);
            frames.push({ t, d: Math.max(1, nextT - t), v, sg: v.map((c, k) => (xs[k].page ? xs[k].page.cyc.sig[c] : c)), cyc: j >= intro.length });
        });
        // Плавная смена: наибольшая среди картинок, у которых кадр сменился; первый кадр круга смыкается с его последним
        const fadeOf = (a, b) => Math.max(0, ...xs.map((x, k) => (!x.page && a[k] !== b[k] && x.p.anim.fade >= 2 ? x.p.anim.fade : 0)));
        const merged = [];
        frames.forEach((f, j) => {
            const prev = merged[merged.length - 1];
            const same = prev && prev.cyc === f.cyc && prev.sg.every((c, k) => c === f.sg[k]);
            if (same) { prev.d += f.d; return; }
            const before = j > 0 ? frames[j - 1].v : null;
            merged.push({ ...f, x: before ? fadeOf(before, f.v) : 0 });
        });
        // Круг: первый его кадр смыкается с последним
        const firstCycle = merged.findIndex((f) => f.cyc);
        if (loops.length && firstCycle >= 0) merged[firstCycle].x = fadeOf(merged[merged.length - 1].v, merged[firstCycle].v);
        for (const x of xs) if (!x.loop && !x.page) x.p.anim.endCell = x.res[posAt(x, H)];
        if (merged.length < 2) return null;
        const r = merged.findIndex((f) => f.cyc);
        const ring = loops.length && r >= 0 && merged.length - r >= 2;
        const base = screen();
        const cells = merged.map((f) => withPar(base.map((v) => {
            const k = xs.findIndex((x) => !x.page && x.n === v.n);
            return k < 0 ? v : view(v.n, xs[k].p, f.v[k]);
        }), new Map(xs.map((x, k) => (x.page ? [x.page, f.v[k]] : null)).filter(Boolean))));
        // Звуки кадров (PA_SOUND, LINK_SOUND): при каждой смене кадра, в том числе при запуске. Без цикла и в разгоне —
        // у кадра своей смены; у цикла — и в разгоне, и в круге (они повторяются с каждым кругом)
        const sounds = [];
        for (const x of xs) {
            const set = !x.page && x.p.anim.sounds;
            if (!set) continue;
            const lastK = x.loop ? Math.ceil((H + T) / x.D) - 1 : x.changes;
            for (let k = 0; k <= lastK && sounds.length < 120; k++) {
                const se = set[x.p.anim.order[k % x.L] + 1];
                if (!se) continue;
                let t = k * x.D;
                if (!x.loop && loops.length && t >= H) t = H - 1;
                sounds.push([Math.max(0, t), se]);
            }
        }
        // Звуки страниц: что она играет на каждом проходе (h音效 у WILLOW GLEN), — на каждом её круге; «один раз» — во вступлении
        for (const x of xs) {
            if (!x.page) continue;
            const c = x.page.cyc;
            const to = loops.length ? H + T : H + 1;
            for (const [tc, se] of c.s) {
                if (c.once) { if (tc < to) sounds.push([loops.length ? Math.min(tc, Math.max(0, H - 1)) : tc, se]); continue; }
                for (let j = 0; j * c.len + tc < to && sounds.length < ANIM_STEP; j++) sounds.push([j * c.len + tc, se]);
            }
        }
        sounds.sort((a, b) => a[0] - b[0]);
        const out = { cells, d: merged.map((f) => f.d), loop: !!ring, ...(ring && r > 0 ? { r } : {}) };
        if (merged.some((f) => f.x >= 2)) out.x = merged.map((f) => (f.x >= 2 ? f.x : 0));
        if (sounds.length) out.s = sounds;
        // par — в шаге есть дорожки страниц: сценарий по имени альбома такой шаг не считает показом (gallery.js, picItems)
        if (prs.length) { out.par = true; lastPar = cells.length; }
        return out;
    };
    // Экран (если сменился) и пауза — в сценарий, без кадра альбома: так ждут эффект экрана и движение картинки, а альбом
    // и раскадровка от этих пауз не меняются
    const note = (wait = 0) => {
        if (st.alt || quiet) return;
        // Экран, где остались одни портреты или пусто, — «картинка не меняется»: плеер держит прошлую. Идёт ролик — экран
        // пишем и пустой: под одним роликом прошлую CG плеер уберёт (scriptOf). В песочнице экран не пишем, паузы
        // остаются: так игра ждёт между звуками
        const vnow = sandbox ? [] : vidsNow();
        // Сцена стёрла свои картинки, а страница рисует — экран есть (у альбома такого кадра нет: он — страницы)
        if (!sandbox && (hasPics() || parShown() || (vnow.length && (st.pics.size || lastPics)))) {
            const key = JSON.stringify(screenPar());
            // Анимацию только что запустили (ещё не рассказали): шаг и тогда, когда экран тот же. На том же экране это
            // «украшение»: пусто — не пишем ничего. После анимации экран — тот, на котором она остановится
            const fresh = [...st.pics].some(([n, p]) => moving(p) && !p.anim.told && !covered(n)) || [...st.par.values()].some((pr) => !pr.told && !pr.done && pr.cyc.frames.length >= 2);
            if (key !== lastPics || fresh) {
                const here = key === lastPics;
                const tl = timeline();
                if (here) extra++;
                // Кадры петель страниц — в свой предел на сцену: считаем только записанные
                if (tl) { if (rec({ k: 'anim', ...tl, ...camOf() })) { lastPics = JSON.stringify(screenPar()); lastCam = camKey(st.cam); parScript += lastPar; screenRec(); } } else if (!here) {
                    // decor — экрана в старых сценариях не было (затемнение, повтор цикла, анимация доиграла): его склейка
                    // считается отдельно (gallery.js)
                    const pics = screenPar();
                    // erased — анимации на экране больше нет (animGone): scriptOf остановит её, если из экрана не сложится картинка
                    if (rec({ k: 'pics', pics, ...(extra > 0 || JSON.stringify(pics) !== JSON.stringify(current()) ? { decor: true } : {}), ...(animGone(pics) ? { erased: true } : {}), ...camOf() })) { lastPics = JSON.stringify(pics); lastCam = camKey(st.cam); screenRec(); }
                }
                if (here) extra--;
            } else if (lastPics && camKey(st.cam) !== lastCam) {
                // Те же картинки, а карта, тон или параллакс другие: пол под прозрачной фигурой сменится. Меткой мимо пределов
                // сценария (как opt и join): scriptOf сложит экран заново и шаг даст, только если картинка и правда другая. Только
                // когда на экране есть прозрачное (CG с прозрачными местами, слой): под плотной CG пола не бывает
                if (ctx && ctx.kind && screen().some((v) => ctx.kind(v.name) === 'layer' || (ctx.kind(v.name) === 'cg' && ctx.partial && ctx.partial(v.name)))) putMark({ k: 'cam', cam: st.cam });
                lastCam = camKey(st.cam);
            }
        } else if (!sandbox && animOn()) {
            // Шла анимация (петля страницы, анимация плагина), а сцена стёрла все картинки и страница погасла: в игре экран пуст.
            // Пустой экран — шаг (без него плеер крутил бы петлю на репликах, которых игра под ней не показывает); дальше пустой
            // экран — «картинка не меняется», как раньше
            if (rec({ k: 'pics', pics: [], erased: true, ...camOf() })) { lastPics = '[]'; lastCam = camKey(st.cam); screenRec(); }
        }
        const vk = JSON.stringify(vnow);
        // lastVids помним, только если шаг записан: rec может отказать (предел шагов роликов), и тогда состояние «в сценарии»
        // не совпадает с запомненным — следующий показ того же ролика не должен считаться уже записанным
        if (!sandbox && vk !== lastVids && rec({ k: 'vid', v: vnow }, true)) lastVids = vk;
        if (spiny && !sandbox && !spineDead) { try { noteSpine(); } catch { spineDead = true; } }
        if (wait > 0) rec({ k: 'wait', n: wait });
    };
    // Снимок экрана со страницами — к кадру альбома (parOf); сам кадр — как без них. plain — этот кадр видели и без
    // страницы (или страница закрыла картинку сцены): он остаётся в альбоме рядом со снимками
    const parStill = (f) => {
        if (!f || !pars || st.alt || f.alt) return;
        const o = overlay();
        const info = parOf.get(f) || { o: [], plain: false };
        if (!o) info.plain = true;
        else {
            const key = JSON.stringify(o.pics);
            if (!info.o.some((x) => JSON.stringify(x) === key)) info.o.push(o.pics);
            if (o.hides) info.plain = true;
        }
        parOf.set(f, info);
    };
    // Клип страницы поверх сцены — при первой паузе или реплике после её включения (кадры сцены и её раскадровка от него
    // не меняются; альбом «…#par»)
    const parClip = () => {
        if (st.alt) return;
        for (const pr of st.par.values()) {
            if (pr.clipped || pr.cyc.frames.length < 2) continue;
            pr.clipped = true;
            const clip = [];
            pr.cyc.frames.forEach((f, k) => {
                if (parCount >= PAR_FRAMES) return;
                const o = overlay(pr, k);
                if (!o) return;
                clip.push({ pics: o.pics, wait: Math.max(1, f.d), anim: true, ...(pr.cyc.once ? {} : { loop: true }) });
                parCount++;
            });
            if (clip.length >= 2) parClips.push(clip);
        }
    };
    // Прошло время: страница отрисовала свои номера («стёрла сцена» больше не мешает им остаться), «один раз» — доиграла
    const parAfter = () => {
        st.gone.clear();
        for (const pr of st.par.values()) {
            pr.ran = true;
            if (pr.cyc.once && !pr.done) { stopPage(pr); pr.done = true; }
        }
    };
    // span — сколько ждёт сценарий (конец анимации), wait — как стояло кадром альбома: кадры альбомов от анимаций не меняются
    const snap = (wait = 0, msg = false, fork = false, span = wait) => {
        snapOwn(wait, msg, fork, span);
        if (!fork && (msg || wait > 0) && (st.par.size || st.gone.size)) parAfter();
    };
    // Кадры на развилках снимаются на конце ветки, а лицо, одежду и эффект игра кладёт сразу после неё, на других номерах и без
    // паузы: игрок состояния «ветка без лица» не видит. Поэтому кадр развилки ждёт первого настоящего кадра (реплика, пауза),
    // и номера, которых при снимке не было, достаются и ему: ветка там та же, а то, что за ней, у всех вариантов общее
    const forkSnaps = new WeakSet();
    let pendFork = [];
    // Глубина «Если» без «иначе» по неизвестному условию: картинки, что легли внутри, помечены guess
    let guessing = 0;
    // Варианты одной развилки — один и тот же набор номеров (другие картинки на них) или одна лишняя деталь у части из них.
    // Снимки, что растут картинка за картинкой (меню, раскладка), — не варианты: дополнять их нечем
    const oneVaried = (list) => {
        const sets = list.map((f) => new Set(f.pics.map((v) => v.n)));
        const all = new Set(sets.flatMap((x) => [...x]));
        let common = 0;
        for (const n of all) if (sets.every((x) => x.has(n))) common++;
        return all.size - common <= 1;
    };
    const mergeForks = (cur) => {
        const list = pendFork;
        pendFork = [];
        const have = new Set(cur.map((v) => v.n));
        for (const pf of list) {
            // Картинку развилки стёрли — после неё уже другой экран, а не её продолжение
            if (![...pf.ids].every((n) => have.has(n))) continue;
            // Только детали сцены (лицо, одежда, пар): портрет или фон, что показали следом, — другая картинка, не продолжение
            // Не берём и то, что игра кладёт лишь «если» (условие по переменной, которой не знаем): у ветки без него такого кадра не бывает
            const add = cur.filter((v) => !pf.ids.has(v.n) && (!ctx || !ctx.kind || ctx.kind(v.name) === 'layer') && !(st.pics.get(v.n) || {}).guess);
            if (!add.length) continue;
            for (const f of pf.frames) {
                // Кадр без основы (CG, портрет) — одни детали и эффекты (руки, воротник, пар): добавка делала из него ещё один кадр без тела
                if (ctx && ctx.kind && !f.pics.some((v) => ['cg', 'portrait'].includes(ctx.kind(v.name)))) continue;
                const own = new Set(f.pics.map((v) => v.n));
                // Следом показали и новую основу (тело, CG, портрет), которой в кадре нет: кадр без неё остался бы деталями на чёрном
                if (ctx && ctx.kind && cur.some((v) => !own.has(v.n) && ctx.kind(v.name) !== 'layer')) continue;
                const shown = new Set(f.pics.map((v) => String(v.name).toLowerCase()));
                // Та же картинка на другом номере (имя с переменной, что кадр веток раскрыл по-своему) — не новая деталь
                const extra = add.filter((v) => !own.has(v.n) && !shown.has(String(v.name).toLowerCase()));
                // Добавка вдвое больше самого кадра — не лицо и пар, а целая картинка, которую игра собирает следом (тело, одежда, волосы):
                // кадр с неполной основой стал бы ещё одним кадром без тела
                if (extra.length && extra.length <= 2 * f.pics.length) { f.was = f.was || f.pics; f.pics = [...f.pics, ...extra].sort((a, b) => a.n - b.n); }
            }
        }
    };
    const snapOwn = (wait, msg, fork, span) => {
        if (!fork) note(span);
        if (sandbox || count() >= MAX_FRAMES) return;
        // Раньше картинка-ролик MV была картинкой «» и считалась именем группы — помним это, чтобы группы не поменялись
        if (!blank) for (const q of st.pics.values()) if (q.blank && q.movie) blank = true;
        if (!hasPics()) return;
        if (fork) {
            const n = frames.length;
            const f = push(current(), 0, false);
            if (f && frames.length > n) forkSnaps.add(f);
            return;
        }
        if (pendFork.length && !st.alt) mergeForks(current());
        if (msg || wait > 0) parClip();
        // Анимация плагина: при первом кадре после запуска — все её кадры по кругу, дальше картинка стоит на своём кадре.
        // Несколько картинок крутятся разом (тело и брызги) — кадры у них идут вместе, как в игре
        const running = [...st.pics].filter(([n, p]) => p.anim && p.anim.started && !p.anim.done && !covered(n)).map(([, p]) => p);
        if (running.length) {
            const keep = running.map((p) => p.cell);
            const len = Math.min(ANIM_CELLS, Math.max(...running.map((p) => p.anim.order.length)));
            for (let k = 0; k < len && animFrames < ANIM_FRAMES; k++) {
                for (const p of running) p.cell = p.anim.order[k % p.anim.order.length];
                // Кадра-файла нет (вырезали при сборке игры) — пропускаем
                if (running.some((p) => p.anim.dir === 'n' && cellName(p, p.cell) && !has(cellName(p, p.cell)))) continue;
                push(current(), Math.min(...running.map((p) => p.anim.wait)), false, { anim: true, ...(running.some((p) => p.anim.loop) ? { loop: true } : {}) });
            }
            running.forEach((p, k) => { p.anim.done = true; p.cell = keep[k]; });
        }
        const cur = current();
        const key = JSON.stringify(cur);
        // Кадр конца своей ветки уже снят: реплика под ним — его пометка, не новый кадр
        if (st.echo === key && !wait) { if (msg && st.echoFrame) { st.echoFrame.msg = true; parStill(st.echoFrame); } return; }
        st.echo = null;
        // Имя с переменной, которой не знаем: кадр на каждый подходящий файл — один раз, дальше стоит первый
        // Варианты цепочки выбора (chainAlts) — только у основы: под картинкой ничего нет, а над ней лежит лицо или другой слой.
        // Цепочка над чужой основой (одежда, головной убор) меняет слой, а не сцену: ×20 кадров на каждую позу съедали бы
        // предел кадров события. Готовые CG без слоёв остаются одним кадром. Одна цепочка — один раз за сцену: дальше
        // (другое лицо, другая реплика) основа стоит одним, главным вариантом. Пауза — только у главного кадра (последнего):
        // варианты подряд без паузы обход принял бы за раскадровку анимации
        const multi = [...st.pics.entries()].find(([n, p]) => p.alts && !p.altsDone && (!p.chainAlts || (cur.some((x) => x.n > n) && !cur.some((x) => x.n < n))));
        if (multi && multi[1].chainAlts && chainDone.has(multi[1].chainAlts)) multi[1].altsDone = true;
        else if (multi) {
            const [n, p] = multi;
            p.altsDone = true;
            if (p.chainAlts) chainDone.add(p.chainAlts);
            p.alts.forEach((name, k) => push(cur.map((x) => (x.n === n ? { ...x, name } : x)), p.chainAlts && k < p.alts.length - 1 ? 0 : wait, msg));
            return;
        }
        const f = push(cur, wait, msg);
        if (msg || wait > 0) parStill(f);
    };
    const changed = () => { st.echo = null; };
    // Имена героев, которые сцена задала сама, для «\N[n]» в тексте: Actors.json их не знает, а в игре они уже другие
    const cast = (texts) => {
        const a = {};
        for (const m of texts.map((t) => String(t ?? '')).join('\n').matchAll(/\\n\[(\d+)\]/gi)) if (st.names.has(Number(m[1]))) a[m[1]] = st.names.get(Number(m[1]));
        return Object.keys(a).length ? { a } : {};
    };
    // Реплика: строки окна как в игре и имя. frame — кадр альбома под ней (как у «Показать текст»); реплики плагинов —
    // кадр только у CSV-диалога (выше), остальные (разворот ExternMessage, выбор) — в сценарий (note)
    const say = (lines, name, frame = true) => {
        if (frame) snap(0, true); else note();
        if (!lines.length) return;
        const used = {};
        for (const m of `${name || ''}\n${lines.join('\n')}`.matchAll(/\\v\[(\d+)\]/gi)) if (st.vars.has(Number(m[1]))) used[m[1]] = st.vars.get(Number(m[1]));
        rec({ k: 'say', l: lines, ...(typeof name === 'string' && name ? { n: name } : {}), ...(Object.keys(used).length ? { v: used } : {}), ...cast([name, ...lines]) });
    };
    // Стереть картинку и всё, что к ней привязано
    // Сцена сама положила или стёрла картинку под номером: то, что оставила выключенная страница, — уже не на экране;
    // gone — до следующей паузы: выключат страницу в тот же миг — её картинка там не останется
    const touch = (n) => { st.stuck.delete(n); st.primed.delete(n); if (st.par.size) st.gone.add(n); };
    const erase = (n, depth = 0) => {
        hostErase(n);
        st.pics.delete(n);
        touch(n);
        const kids = st.kids.get(n);
        st.kids.delete(n);
        // Стёртый номер больше ничей ребёнок: новая картинка на нём родителя не наследует (как в advanced_pictures)
        if (!depth) for (const [parent, list] of st.kids) if (list.includes(n)) st.kids.set(parent, list.filter((k) => k !== n));
        st.comp.delete(n);
        if (kids && depth < 8) for (const k of kids) erase(k, depth + 1);
        changed();
    };
    const clearAll = () => { for (const n of new Set([...st.pics.keys(), ...st.stuck.keys(), ...[...st.par.values()].flatMap((pr) => [...pr.slots])])) touch(n); st.pics.clear(); st.kids.clear(); st.comp.clear(); for (const [id, l] of [...st.sp]) if (l.pic !== undefined) dropLayer(id); st.spHost.clear(); changed(); };
    const showPic = (n, raw, o, x, y, zx, zy, op, b = 0) => {
        // MoviePicture: приготовленный ролик встаёт на ближайшую картинку без имени (так и в плагине), картинка с именем
        // его не берёт — он ждёт дальше. Картинка без имени под ролик по-старому (mvRaw) — «» для групп и петель
        const vid = String(raw ?? '') === '' && st.movie ? st.movie : null;
        const r = vid ? { name: '' } : resolve(raw) || (st.mvRaw ? { name: '' } : null);
        if (!r) { st.pics.delete(n); changed(); return; }
        const p = { name: r.name, o: o || 0, x: Number(x) || 0, y: Number(y) || 0, zx: zx ?? 100, zy: zy ?? 100, op: op ?? 255 };
        if (r.alts) { p.alts = r.alts; if (strict) unsure = true; }
        if (arms.length && r.name) {
            const a = arms[arms.length - 1];
            const m = armShows.get(a.chain) || armShows.set(a.chain, new Map()).get(a.chain);
            (m.get(n) || m.set(n, []).get(n)).push({ val: a.val, name: r.name });
        }
        // PictureAnimation: «подготовить» стоит перед показом и действует на следующую показанную картинку
        if (st.pa) {
            p.anim = { ...st.pa, started: false, done: false, order: [...Array(st.pa.cells).keys()] };
            // Звуки кадров, которые события заказали до «подготовить», достаются этой картинке
            if (Object.keys(st.paSounds).length) { p.anim.sounds = st.paSounds; st.paSounds = {}; }
            st.pa = null;
        }
        // MoviePicture (MV): «MP_SET_MOVIE» перед показом — имя ролика у картинки (MP_SET_LOOP по нему зовёт петлю), как раньше
        if (st.mvRaw) { p.mv = st.mvRaw; st.mvRaw = null; if (!r.name) p.blank = true; }
        if (vid) { p.movie = { ...vid, own: depthNow === 0, ...(b ? { b } : {}) }; st.movie = null; }
        // Привязки (advanced_pictures) живут на номере: новая картинка под тем же номером остаётся ребёнком того же родителя, а её
        // дети — её (так делает сам плагин: лицо меняют показом новой картинки на номер лица)
        if (guessing) p.guess = true;
        if (r.name && Number(p.op) > 0) lit.add(r.name);
        st.pics.set(n, p);
        // Картинка, показанная после переноса, — уже на новой карте: её пол можно рисовать (floorCam)
        if (r.name && st.cam && st.cam.carry && !sandbox) st.cam = { ...st.cam, carry: false };
        touch(n);
        changed();
    };
    const movePic = (n, o, x, y, zx, zy, op) => {
        const p = st.pics.get(n);
        // На экране под этим номером — картинка, что оставила страница: двигают и гасят её
        const v = st.stuck.get(n);
        if (v) st.stuck.set(n, { ...v, ...(x !== undefined ? { x: Number(x) || 0, y: Number(y) || 0 } : {}), o: o || 0, zx: zx ?? v.zx, zy: zy ?? v.zy, op: op ?? v.op });
        if (!p) return;
        if (x !== undefined) { p.x = Number(x) || 0; p.y = Number(y) || 0; }
        const hidden = Number(p.op ?? 255) <= 0;
        p.o = o || 0; p.zx = zx ?? p.zx; p.zy = zy ?? p.zy; p.op = op ?? p.op;
        if (p.name && Number(p.op ?? 255) > 0) lit.add(p.name);
        // Анимацию показали невидимой и теперь проявляют (плавная смена анимаций): её кадры — заново, уже видимые
        if (hidden && Number(p.op) > 0 && p.anim && p.anim.started) p.anim.done = false;
        changed();
    };
    const varOf = (n) => (st.vars.has(n) ? st.vars.get(n) : undefined);
    // --- Камера (W2). Каждая правка — новый объект: снимки в кадрах и шагах сценария остаются прежними. В песочнице (разворот
    // ExternMessage, проходы параллельной страницы) камеру не трогаем: сцену она не двигает
    const setCam = (patch) => { if (!sandbox) st.cam = { ...(st.cam || {}), ...patch }; };
    const keepCam = () => { const c = st.cam || {}; return { ...(c.tone ? { tone: c.tone } : {}), ...(c.dark ? { dark: true } : {}) }; };
    // Перенос: новая карта, игрок на клетке, экран на нём (прокрутки, параллакс и фон боя — карты). Тон и затемнение — экрана, они
    // остаются. Карту не знаем (номер в переменной, которой нет) — камеры с картой нет, пола тоже
    const transferCam = (map, x, y) => {
        if (sandbox) return;
        st.cam = Number(map) > 0 && Number.isFinite(x) && Number.isFinite(y) ? { map: Number(map), x, y, how: 'A', carry: true, ...keepCam() } : { map: null, ...keepCam() };
    };
    // Игрок встал на клетку (203, $gamePlayer.locate): Game_Player.center — экран снова на нём
    const locateCam = (x, y) => {
        if (!st.cam || st.cam.map == null || sandbox) return;
        const { dx, dy, sx, sy, ...rest } = st.cam;
        st.cam = { ...rest, x, y, how: 'A' };
    };
    // После развилки по неизвестному (fork — камера до неё, pick — взятая ветка): комнату решила ветка — место сомнительное (movesAway)
    const doubtCam = (cmds, branches, pick, fork) => {
        if (sandbox || !st.cam || st.cam.doubt) return;
        const from = fork && fork.map != null ? fork.map : null;
        const now = st.cam.map != null ? st.cam.map : null;
        if ((fork && fork.doubt) || now !== from || branches.some((b, k) => k !== pick && movesAway(cmds, b, ces, from))) st.cam = { ...st.cam, doubt: true };
    };
    // Место стало неточным (случайный шаг, «к игроку», зум и свободная камера плагином): та же комната, сдвиг не знаем
    const vagueCam = () => { if (st.cam && st.cam.map != null && st.cam.how !== 'C') setCam({ how: 'B2' }); };
    // Прокрутка карты (204, $gameMap.startScroll): по осям, по порядку — упор в край у каждой своей (mapFloor.camera)
    const scrollCam = (dir, n) => {
        if (!st.cam || st.cam.map == null || !(n > 0)) return;
        const ax = dir === 4 || dir === 6 ? 'sx' : dir === 2 || dir === 8 ? 'sy' : null;
        if (ax) setCam({ [ax]: [...(st.cam[ax] || []), dir === 2 || dir === 6 ? n : -n] });
    };
    // Маршрут игрока (205 с персонажем −1): шаги 1–8 и прыжок двигают клетку, а экран едет за игроком. Случайный шаг, «к игроку»,
    // «вперёд» (куда смотрит, не знаем) — место неточное. После прокрутки или положения экрана экран за игроком едет не сразу
    // (Game_Player.updateScroll) — тоже неточное
    const routeCam = (route) => {
        if (!st.cam || st.cam.map == null || !route || !Array.isArray(route.list)) return;
        let { x, y } = st.cam;
        const known = Number.isFinite(x) && Number.isFinite(y);
        let moved = false;
        let vague = false;
        for (const m of route.list) {
            const code = m && m.code;
            const d = ROUTE_STEP[code];
            if (d) { moved = true; if (known) { x += d[0]; y += d[1]; } } else if (code === 14) {
                moved = true;
                if (known) { x += Number(m.parameters?.[0]) || 0; y += Number(m.parameters?.[1]) || 0; }
            } else if (code >= 9 && code <= 13) vague = true;
        }
        if (!moved && !vague) return;
        if (known && moved) setCam({ x, y });
        if (vague || !known || st.cam.sx || st.cam.sy) vagueCam();
    };
    // Скрипт с камерой: перенос, «поставить игрока», центр экрана, положение экрана числами; зум и прочее — место неточное
    const scriptCam = (src) => {
        let m = JS_TRANSFER.exec(src);
        if (m) transferCam(Number(m[1]), Number(m[2]), Number(m[3]));
        m = JS_LOCATE.exec(src);
        if (m) locateCam(Number(m[2]), Number(m[3]));
        m = JS_DISPLAY.exec(src);
        if (m && st.cam && st.cam.map != null) { const { x, y, sx, sy, ...rest } = st.cam; if (!sandbox) st.cam = { ...rest, dx: Number(m[1]), dy: Number(m[2]), how: rest.how === 'C' ? 'C' : 'A' }; }
        m = JS_SCROLL.exec(src);
        if (m) scrollCam(Number(m[1]), Number(m[2]));
        if (JS_CAMERA.test(src)) vagueCam();
        if (/\$gameScreen\s*\.\s*startFadeOut\s*\(/.test(src)) setCam({ dark: true });
        if (/\$gameScreen\s*\.\s*startFadeIn\s*\(/.test(src)) setCam({ dark: false });
    };
    const setVar = (n, v) => { st.rnd.delete(n); if (typeof v === 'number') st.nums.add(n); if (typeof v === 'number' || typeof v === 'string') st.vars.set(n, v); else st.vars.delete(n); };
    // Ролик плагина (MoviePicture, MovieManager): имя внутри movies/ без расширения; с переменной в имени («\V[4]_2» —
    // вторая часть каждой сцены) — все подходящие: так их и крутит игра
    const movie = (raw, loop) => {
        if (sandbox || !ctx || !ctx.movies) return;
        const name = fill(raw).toLowerCase();
        if (!name) return;
        const hits = name.includes(WILD) ? matching(ctx, 'movie', name, ctx.movies, 1) : ctx.movies.includes(name) ? [name] : [];
        const wild = name.includes(WILD);
        for (const h of hits) {
            if (!wild) wildMovies.delete(h); else if (!movies.has(h)) wildMovies.add(h);
            movies.set(h, movies.get(h) || !!loop);
        }
    };
    // Ролик для слоя плеера: один файл (с переменной в имени — только если подходит ровно один) и его путь в оглавлении
    // (ctx.videoRel: имя в movies/ → файл)
    const movieOne = (raw) => {
        if (!ctx || !ctx.movies || !ctx.videoRel) return null;
        const name = fill(raw).toLowerCase();
        if (!name) return null;
        const hits = name.includes(WILD) ? matching(ctx, 'movie', name, ctx.movies, 1) : ctx.movieSet.has(name) ? [name] : [];
        return hits.length === 1 ? ctx.videoRel(hits[0]) : null;
    };
    // MP_SET_OUTER_MOVIE: путь от корня игры с расширением («img/pictures/gus_e/gus_e01_01.webm»)
    const outerOne = (raw) => (ctx && ctx.outerRel ? ctx.outerRel(fill(raw)) : null);
    // Свойства ролика на картинке n: громкость, скорость, пауза. Кадры альбома от них не меняются (changed не зовём)
    const vset = (n, patch) => { const q = st.pics.get(n); if (q && q.movie) q.movie = { ...q.movie, ...patch }; };
    // Игра ждёт конца ролика (MoviePicture WAIT, MP_SET_WAIT, «если ролик кончился» в цикле). Приготовленный (pre) и
    // тот, у которого нет файла, не ждём. В песочнице ожидания нет
    const vwait = (s) => {
        if (sandbox) return;
        if (s[0] === 'p') { const q = st.pics.get(Number(s.slice(1))); if (!q || !q.movie || !q.movie.f || q.movie.pre) return; } else if (!st.vids.has(s)) return;
        note();
        rec({ k: 'vwait', s }, true);
    };
    // PKD_VPlayer: «ShowVAnim(id, имя, x, y, петля)» — слой на экране; ролики на клетках карты не воспроизводим
    const vanim = (id, raw, x, y, loop, low) => {
        const f = typeof raw === 'string' ? movieOne(raw) : null;
        if (!f || id === undefined || id === null || id === UNKNOWN) return;
        st.vids.set(`v${String(id)}`, { f, loop: !!loop, x: Number.isFinite(x) ? x : 0, y: Number.isFinite(y) ? y : 0, ...(loop ? {} : { keep: true }), ...(low ? { low: true } : {}), ...(depthNow === 0 ? { own: true } : {}) });
    };
    const VANIM = /^(?:window\s*\.\s*)?(ShowVAnim|ShowVAnimOnSpriteset|ShowVAnimScreenBelowPictures|DeleteVAnim|SetEndScriptToVAnim)\s*\(/;
    const vanimScript = (s) => {
        const m = VANIM.exec(s);
        if (!m) return;
        const a = callArgs(s, m[0].length).map((x) => evaluate(tokenize(x), st));
        if (m[1] === 'DeleteVAnim') { st.vids.delete(`v${String(a[0])}`); return; }
        if (m[1] === 'SetEndScriptToVAnim') {
            // Конец ролика зовёт другой ролик на том же месте («5.1MOV1» → петля «5.2MOV1»): плеер сменит его сам
            const v = st.vids.get(`v${String(a[0])}`);
            const inner = typeof a[1] === 'string' ? VANIM.exec(a[1].trim()) : null;
            if (v && inner && inner[1] !== 'DeleteVAnim' && inner[1] !== 'SetEndScriptToVAnim') {
                const b = callArgs(a[1].trim(), inner[0].length).map((x) => evaluate(tokenize(x), st));
                const f = typeof b[1] === 'string' ? movieOne(b[1]) : null;
                if (f) v.nx = { f, loop: b[4] !== false, x: typeof b[2] === 'number' ? b[2] : v.x, y: typeof b[3] === 'number' ? b[3] : v.y };
            }
            return;
        }
        vanim(a[0], a[1], typeof a[2] === 'number' ? a[2] : 0, typeof a[3] === 'number' ? a[3] : 0, a[4] !== false, m[1] === 'ShowVAnimScreenBelowPictures');
    };
    const mention = (raw) => {
        if (sandbox) return;
        const name = String(raw || '').toLowerCase();
        if (name && ctx && ctx.has(name)) mentions.add(name);
    };
    const paStart = (n, loop, type, custom) => {
        const p = st.pics.get(Number(n));
        if (!p || !p.anim) return;
        const all = [...Array(p.anim.cells).keys()];
        const order = type === 2 ? [...all, ...all.slice(1, -1).reverse()]
            : type === 3 && Array.isArray(custom) && custom.length ? custom.map((c) => Math.max(0, Math.min(p.anim.cells - 1, Number(c) - 1))).filter(Number.isFinite) : all;
        Object.assign(p.anim, { started: true, done: false, loop: !!loop, order, told: false, soft: false, frozen: false, endCell: undefined });
    };
    const paInit = (cells, wait, dir, fade) => {
        cells = Math.round(Number(cells) || 1);
        if (cells > 1) st.pa = { cells: Math.min(cells, 200), wait: Math.max(1, Math.round(Number(wait) || 1)), dir: PA_DIR[String(dir || '縦').toLowerCase()] || PA_DIR[dir] || 'v', fade: Math.max(0, Math.min(9999, Math.round(Number(fade) || 0))) };
    };
    // Остановка: обычная доигрывает круг один раз и встаёт на последний кадр, принудительная — сразу картинка: следующая запись экрана пишет её неподвижной
    const paStop = (n, force) => {
        const p = st.pics.get(Number(n));
        if (!p || !p.anim || !p.anim.started) return;
        if (force) { p.anim.frozen = true; lastPics = ''; } else if (p.anim.loop && !p.anim.soft) { p.anim.soft = true; p.anim.told = false; }
    };
    // Звук кадра «LINK_SOUND»: файл по имени среди звуков игры, неизвестное имя пропускаем
    const paLink = (cell, a) => {
        const hit = ctx && ctx.audio && a && a.name ? ctx.audio('se', String(a.name)) : null;
        if (hit && Number.isFinite(Number(cell))) st.paSounds[Math.round(Number(cell))] = { f: hit.rel, vol: num(a.volume, 90), pitch: num(a.pitch, 100), pan: num(a.pan, 0) };
    };
    // Число из аргумента плагина: «\V[3]» — значение переменной
    const argNum = (s) => { const m = /^\\v\[(\d+)\]$/i.exec(String(s || '').trim()); return m ? Number(varOf(Number(m[1]))) : Number(s); };
    // Игра с системой CG из кода (ctx.codeCg, galleryCodeCg): «loadCG 1 Garden», «face 5» картинок не называют, какие файлы
    // встанут и под какими номерами, решает код игры. Его прогоняют на бумаге и делают то же, что команды 231/232/235:
    // кадры, сценарий и ветки идут дальше сами. Состояние кода — st.cg, каждый раз новое (clone() копирует поле как есть).
    // Ответ: true — команду разобрали
    const codeCgRun = (word, a) => {
        const spec = ctx.codeCg;
        // Новая поза начинается с чистого состояния. Героиню берём той, под которой нашлось больше файлов игры: у сцен родов
        // имена зовут число детей (9_1_1), при нуле таких файлов нет
        let r;
        if (word === 'loadCG') {
            for (const base of cgBases(spec)) {
                const t = galleryCodeCg.run(spec, base, word, a, st.pics);
                const hit = t.ops.filter((o) => o.op === 'show' && has(String(o.name).toLowerCase())).length;
                if (!r || hit > r.hit) r = { ...t, hit };
            }
        } else r = galleryCodeCg.run(spec, st.cg || cgBases(spec)[0], word, a, st.pics);
        if (r.halted) return true;
        st.cg = r.state;
        const mirror = (o) => Number(o.zx) < 0 || Number(o.zy) < 0;
        for (const o of r.ops) {
            if (o.op === 'erase') erase(o.id);
            // Картинка с отрицательным масштабом — зеркальная (рентген-врезки): склейка кадра зеркала не умеет, такой слой
            // не кладём вовсе, чем положить неверный. Файла нет — игра рисует пустое место, старая картинка под номером уходит
            else if (mirror(o) || (o.op === 'show' && !has(String(o.name).toLowerCase()))) { erase(o.id); if (mirror(o)) codeMirror++; }
            else if (o.op === 'show') { showPic(o.id, o.name, o.origin, o.x, o.y, o.zx, o.zy, o.opacity, o.blend); ctx.codeNames.add(o.name); }
            else if (o.op === 'move') { const q = st.pics.get(o.id); movePic(o.id, o.origin ?? (q ? q.o : 0), o.x, o.y, o.zx, o.zy, o.opacity); }
        }
        return true;
    };
    // Те же игры: «ShowPicture 120 папка/имя CENTER 640 360 100 100 255 0» (Gimmer_FolderPictures) и «MovePicture 120 x:740
    // opacity:255 duration:5 wait» (TDDP_MovePictureEx) — только если игра объявила плагин. Аргументы — как читают плагины:
    // «var:N» — переменная, у второго «vN» и «+N»/«-N» от нынешнего значения
    const codeGimmer = (a) => {
        if (a.length < 7) return;
        const id = parseInt(a[0], 10);
        const val = (s, d) => { const m = /^var:(\d+)$/i.exec(String(s)); return m ? (typeof varOf(Number(m[1])) === 'number' ? varOf(Number(m[1])) : d) : num(parseInt(s, 10), d); };
        const raw = /^var:(\d+)$/i.exec(a[1]) ? `\\v[${/^var:(\d+)$/i.exec(a[1])[1]}]` : a[1].replace(/\\+/g, '/');
        showPic(id, raw, String(a[2]).toUpperCase() === 'CENTER' ? 1 : 0, val(a[3], 0), val(a[4], 0), val(a[5], 100), val(a[6], 100), val(a[7], 255), val(a[8], 0));
    };
    const codeMove = (a) => {
        const v = (s) => { const m = /^v(\d+)$/.exec(String(s)); return m ? varOf(Number(m[1])) : s; };
        const id = Number(v(a[0]));
        const q = st.pics.get(id);
        if (!q) return;
        const kv = {};
        for (const t of a.slice(1)) { const m = /([A-Za-z]+):(\S+)/.exec(t); if (m) kv[m[1]] = v(m[2]); }
        if (a.slice(1).includes('wait')) kv.wait = true;
        const pick = (cur, ...keys) => {
            const k = keys.find((x) => kv[x] !== undefined);
            if (k === undefined) return cur;
            const s = String(kv[k]);
            return s[0] === '+' ? cur + Number(s.slice(1)) : s[0] === '-' ? cur - Number(s.slice(1)) : num(s, cur);
        };
        const dur = num(kv.d ?? kv.duration, 60);
        const org = kv.or ?? kv.origin;
        movePic(id, org === undefined ? q.o : (/^\d+$/.test(String(org)) ? Number(org) : String(org).toLowerCase() === 'center' ? 1 : 0),
            pick(q.x, 'x'), pick(q.y, 'y'), pick(q.zx, 'w', 'width', 'scaleX'), pick(q.zy, 'h', 'height', 'scaleY'), pick(q.op, 'op', 'opacity'));
        if (kv.wait && dur > 0) note(dur);
    };
    // Drill_up (ctx.drill — drillFrames.sceneData). «>图片动画序列 : 图片[n] : 创建动画序列 : 动画序列[m]» (v1.0 — «设置动画序列»)
    // вешает на картинку n последовательность m: плагин меняет только рисунок, а место, масштаб и прозрачность — у картинки.
    // Играет набор по умолчанию («默认的状态元集合»; из нескольких случайных — первый), узел («播放状态节点», цепочка состояний
    // подряд), набор из команды («播放简单状态元集合», «修改集合») или действие («播放动作元» — один раз). «销毁/关闭» — снова
    // сама картинка. Номер — «图片[n]», «批量图片[a,b]» или из известной переменной («图片变量[v]»).
    // «>简易对话图 : 执行 : 图[n]» (Drill_DialogSingleSprite) — картинка диалога посреди экрана поверх всего; игра ждёт нажатия, как
    // на реплике: кадр, и картинка уходит
    const DRILL_DIALOG = 100000;   // номер картинки диалога: выше любых картинок игры
    const DRILL_ORDER = 600;       // кадров игры в круге: задержки разной длины — повторами кадра по их общему делителю, длиннее — средним темпом
    const drillPlay = (p, list, loop) => {
        if (!list || list.names.length < 1) return;
        const cells = [...new Set(list.names)];
        // Последовательность без единого кадра CG — украшение поверх сцены, а не её анимация: полоса мозаики на прозрачном
        // холсте (FilterTamsin у Ashen Crown) мерцала бы в каждом кадре портрета, лодка мини-игры 210×210 стала бы «сценой».
        // Картинка остаётся сама собой, как без разбора команд
        if (ctx.kind && !cells.some((n) => ctx.kind(n) === 'cg')) return;
        const idx = list.names.map((x) => cells.indexOf(x));
        let wait = list.ticks.reduce((a, b) => gcd(a, b));
        let order = idx.flatMap((k, j) => Array(Math.round(list.ticks[j] / wait)).fill(k));
        if (order.length > DRILL_ORDER) { wait = Math.max(1, Math.round(list.ticks.reduce((a, b) => a + b, 0) / idx.length)); order = idx; }
        p.anim = { cells: cells.length, wait, dir: 'drill', names: cells, fade: 0, started: true, done: false, loop: !!loop, order, told: false, soft: false, frozen: false };
        delete p.cell;
        lastPics = '';
        changed();
    };
    const drillCommand = (text) => {
        const parts = text.split(':').map((s) => s.trim());
        const d = ctx && ctx.drill;
        if (parts[0] === '>简易对话图') {
            const m = /^图\[(\d+)\]$/.exec(parts[2] || '');
            const name = parts[1] === '执行' && m && d.dialog.get(Number(m[1]));
            if (name && has(name) && !sandbox && !st.alt) {
                // Посреди экрана — левым верхним углом на своём месте: картинка во весь экран встаёт ровно на него, как CG
                const sz = d.sizeOf && d.sizeOf(name);
                if (sz) showPic(DRILL_DIALOG, name, 0, Math.round((d.screen.w - sz.w) / 2), Math.round((d.screen.h - sz.h) / 2), 100, 100, 255);
                else showPic(DRILL_DIALOG, name, 1, d.screen.w / 2, d.screen.h / 2, 100, 100, 255);
                snap(0, true);
                erase(DRILL_DIALOG);
            }
            return true;
        }
        if (parts[0] !== '>图片动画序列') return false;
        const t = /^(批量)?图片(变量)?\[([^\]]*)\]$/.exec(parts[1] || '');
        if (!t) return true;
        const nums = t[3].split(',').map((x) => Number(x.trim())).map((x) => (t[2] ? Number(varOf(x)) : x)).filter((x) => Number.isInteger(x) && x > 0);
        const arg = (re) => re.exec(parts[3] || '')?.[1];
        const names = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean);
        for (const n of nums) {
            const p = st.pics.get(n);
            if (!p) continue;
            const act = parts[2];
            if (act === '创建动画序列' || act === '设置动画序列') {
                const seq = d.seqs.get(Number(arg(/^动(?:画|作)序列\[(\d+)\]$/)));
                if (!seq) continue;
                p.drill = seq;
                drillPlay(p, seq.states.get(seq.def.find((s) => seq.states.has(s))), true);
            } else if (!p.drill) continue;
            else if (act === '销毁动画序列' || act === '关闭动画序列') { delete p.drill; delete p.anim; lastPics = ''; changed(); }
            else if (act === '播放默认的状态元集合' || act === '还原默认集合') drillPlay(p, p.drill.states.get(p.drill.def.find((s) => p.drill.states.has(s))), true);
            else if (act === '播放简单状态元集合' || /^修改集合/.test(act)) drillPlay(p, p.drill.states.get(names(arg(/^集合\[([^\]]*)\]$/)).find((s) => p.drill.states.has(s))), true);
            else if (act === '播放状态节点') {
                const states = p.drill.nodes.get(String(arg(/^状态节点\[([^\]]*)\]$/) || '').trim());
                if (!states) continue;
                const chain = { names: [], ticks: [] };
                for (const s of states) { const l = p.drill.states.get(s); if (l) { chain.names.push(...l.names); chain.ticks.push(...l.ticks); } }
                drillPlay(p, chain.names.length ? chain : null, true);
            } else if (act === '播放动作元' || act === '播放动作') drillPlay(p, p.drill.acts.get(names(arg(/^动作元\[([^\]]*)\]$/))[0]), false);
        }
        return true;
    };
    const plugin = (c, cmds = null, at = -1) => {
        const p = c.parameters || [];
        // Команды Drill_up — по «:» (имена в них с пробелами), остальные — по словам
        if (c.code === 356 && ctx && ctx.drill && /^\s*>/.test(String(p[0] || '')) && drillCommand(String(p[0]).trim())) return;
        if (c.code === 356) {
            // Команды SimpleVoice MV разбирает по пробелу «ASCII»: в имени файла бывает «　» (ナオ　おはよう у Juniper Hollow)
            const words = /^\s*SV_/i.test(String(p[0] || '')) ? String(p[0]).trim().split(/ +/) : String(p[0] || '').trim().split(/\s+/);
            const cmd = words[0].toUpperCase();
            const a = words.slice(1);
            // В песочнице (разворот ExternMessage) картинок сцены не трогаем
            if (ctx && ctx.codeCg && !sandbox) {
                if (ctx.codeCg.words.has(words[0])) { codeCgRun(words[0], a); return; }
                if (ctx.codeCg.plugins && ctx.codeCg.plugins.gimmer && cmd === 'SHOWPICTURE') { codeGimmer(a); return; }
                if (ctx.codeCg.plugins && ctx.codeCg.plugins.tddp && words[0] === 'MovePicture') { codeMove(a); return; }
            }
            if (cmd === 'PA_INIT' || cmd === 'ピクチャのアニメーション準備') paInit(argNum(a[0]), argNum(a[1]), a[2], argNum(a[3]));
            else if (cmd === 'PA_START' || cmd === 'ピクチャのアニメーション開始') paStart(argNum(a[0]), false, argNum(a[1]), a[2] && safeJson(a[2]));
            else if (cmd === 'PA_START_LOOP' || cmd === 'ピクチャのループアニメーション開始') paStart(argNum(a[0]), true, argNum(a[1]), a[2] && safeJson(a[2]));
            // Ebi_PictureDoublSwaping: «EPDS_Swap x y файл» ставит картинку на второй номер плагина (по умолчанию 2: первый —
            // прежняя, она гаснет вместе с заменой), «EPDS_Clear» убирает оба. Имя — с папкой через «\\»
            else if (cmd === 'EPDS_SWAP') { if (a.length > 2) { st.pics.delete(1); showPic(2, a.slice(2).join(' ').replace(/\\+/g, '/'), 0, argNum(a[0]), argNum(a[1]), 100, 100, 255); } }
            else if (cmd === 'EPDS_CLEAR') { erase(1); erase(2); }
            else if (cmd === 'PA_SET_CELL' || cmd === 'ピクチャのアニメーションセル設定') setCell(argNum(a[0]), argNum(a[1]));
            else if (cmd === 'PA_PROG_CELL' || cmd === 'ピクチャのアニメーションセル進行') { const q = st.pics.get(argNum(a[0])); if (q && q.anim) setCell(argNum(a[0]), (q.cell || 0) + 1); }
            // «Дождаться конца анимации» — её показали целиком
            else if (cmd === 'PA_WAIT' || cmd === 'ピクチャのアニメーションウェイト') { const q = st.pics.get(argNum(a[0])); if (q && q.anim) snap(q.anim.wait, false, false, animSpan(q)); }
            // Остановка анимации (обычная и принудительная) и заказ звука кадра: аргументы остаются упоминаниями, как раньше
            else if (cmd === 'PA_STOP' || cmd === 'ピクチャのアニメーション終了' || cmd === 'PA_STOP_FORCE' || cmd === 'ピクチャのアニメーション強制終了') {
                paStop(argNum(a[0]), /FORCE|強制/.test(cmd));
                for (const w of a) mention(w);
            } else if (cmd === 'PA_SOUND' || cmd === 'ピクチャのアニメーション効果音予約') {
                st.paSoundAt = Math.round(argNum(a[0])) || 0;
                for (const w of a) mention(w);
            }
            // SimpleVoice: «SV_PLAY_VOICE имя [громкость высота панорама канал]»
            else if (cmd === 'SV_PLAY_VOICE' || cmd === 'SV_ボイスの演奏' || cmd === 'SV_PLAY_LOOP_VOICE' || cmd === 'SV_ボイスのループ演奏') {
                voice(a[0], { volume: argNum(a[1]), pitch: argNum(a[2]), pan: argNum(a[3]) }, /LOOP|ループ/.test(cmd), argNum(a[4]));
            } else if (cmd === 'SV_STOP_VOICE' || cmd === 'SV_ボイスの停止') rec({ k: 'stop', kind: 'voice', fade: 0 });
            // Звук по ID из таблицы игры («PlayBGMId H06», data/Bgm_list.json: bgmID → File): Hollow Spire включает так музыку 97 сцен из 120
            // BGV — фоновый голос из той же таблицы фонов (Bgs_list): голос по кругу
            else if (/^PLAY(BGM|BGS|BGV|SE)ID$/.test(cmd) && ctx && ctx.soundIds && ctx.audio) {
                const kind = cmd.slice(4, -2).toLowerCase();
                const folder = kind === 'bgv' ? 'bgs' : kind;
                const row = ctx.soundIds[folder] && ctx.soundIds[folder].get(String(a[0] ?? ''));
                const hit = row ? ctx.audio(folder, row.file) : null;
                if (hit) {
                    const step = { k: 'snd', kind: kind === 'bgv' ? 'vloop' : hit.voice ? 'voice' : kind, f: hit.rel, vol: kind === 'bgm' && Number.isFinite(row.vol) ? row.vol : num(a[1], 90), pitch: num(a[2], 100), pan: num(a[3], 0) };
                    if (step.kind === 'bgm') st.bgmNow = step;
                    rec(step);
                }
            } else if (cmd === 'STOPBGS' && ctx && ctx.soundIds) rec({ k: 'stop', kind: 'bgs', fade: 0 });
            else if (cmd === 'MP_SET_MOVIE' || cmd === 'MP_動画設定') { st.mvRaw = a[0]; movie(a[0], false); st.movie = { f: movieOne(a[0]), loop: false }; }
            else if (cmd === 'MP_SET_LOOP' || cmd === 'MP_ループ設定') {
                const n = argNum(a[0]);
                const q = st.pics.get(n);
                const on = /^(on|true|1)$/i.test(a[1] || 'on');
                if (q && q.mv && on) movie(q.mv, true);
                vset(n, { loop: on });
            } else {
                // Остальные команды MoviePicture — свойства ролика на картинке; их аргументы по-прежнему и упоминания
                // (имена картинок вида «15» бывают)
                const n = argNum(a[0]);
                if (cmd === 'MP_SET_OUTER_MOVIE' || cmd === 'MP_外部動画設定') st.movie = { f: outerOne(a[0]), loop: false };
                else if (cmd === 'MP_SET_WAIT' || cmd === 'MP_ウェイト設定') vwait(`p${n}`);
                else if (cmd === 'MP_SET_VOLUME' || cmd === 'MP_音量設定') vset(n, { vol: argNum(a[1]) });
                else if (cmd === 'MP_SET_SPEED' || cmd === 'MP_速度設定') vset(n, { rate: argNum(a[1]) });
                else if (cmd === 'MP_SET_PAUSE' || cmd === 'MP_ポーズ設定') vset(n, { pause: /^(on|true|1)$/i.test(a[1] || 'on') });
                else if ((cmd === 'MP_SET_LIMIT' || cmd === 'MP_リミット設定') && argNum(a[1]) <= PRELOAD_LIMIT) vset(n, { pre: true });
                else missSound(words[0]);
                for (const w of a) mention(w);
            }
            return;
        }
        // MZ: [плагин, команда, подпись, { аргументы }]
        const args = (p[3] && typeof p[3] === 'object') ? p[3] : {};
        // Склеенная картинка: слои к базовой по номеру. Повторный показ базы список не трогает (так и в плагине), стирание — да
        if (/ComposePicture/i.test(String(p[0])) && p[1] === 'composePicture') {
            const kids = (safeJson(args.additionalImages) || []).map((e) => safeObj(e) || {}).map((e) => ({ raw: String(e.name || '').replace(/^pictures\//i, ''),
                x: num(e.offsetX, 0), y: num(e.offsetY, 0), zx: num(e.scaleX, 100), zy: num(e.scaleY, 100), op: num(e.opacity, 255) }));
            st.comp.set(argNum(args.basePictureId), kids);
            changed();
            return;
        }
        if (p[0] === 'Live2DInterfaceMZ' && l2dOn && !spineDead) { try { l2dFace(p[1], args); } catch { spineDead = true; } }
        if (p[0] === 'MoviePicture' && p[1] === 'PREPARE') {
            const loop = args.loop === 'true' || args.loop === true;
            movie(args.fileName, loop);
            st.movie = { f: movieOne(args.fileName), loop, vol: num(args.volume, 100), ...(args.autoplay === 'false' || args.autoplay === false ? { pause: true } : {}) };
            return;
        }
        // Остальное у роликов — свойства и ожидание; дальше команда идёт как раньше (упоминания аргументов)
        if (p[0] === 'MoviePicture') {
            const n = argNum(args.pictureId);
            if (p[1] === 'WAIT') vwait(`p${n}`);
            else if (p[1] === 'PLAY' || p[1] === 'PAUSE') vset(n, { pause: p[1] === 'PAUSE' });
            else if (p[1] === 'SET_VOLUME') vset(n, { vol: argNum(args.volume) });
            else if (p[1] === 'SET_RATE') vset(n, { rate: argNum(args.rate) });
        }
        if (/VPlayer/i.test(String(p[0]))) {
            // «Screen, above/below windows» — на экране, «Map, …» — на карте (не воспроизводим)
            if (p[1] === 'ShowVAnim' && !/map/i.test(String(args.order || ''))) vanim(String(args.id ?? ''), String(args.id ?? ''), argNum(args.x), argNum(args.y), String(args.isLoop) !== 'false', false);
            else if (p[1] === 'DeleteVAnim') st.vids.delete(`v${String(args.id ?? '')}`);
        }
        // Фоновый голос KCH_BackgroundVoice_AudioVoice («PlayBGV»: файл в audio/bgv, по кругу) — голос по кругу; «Stop…» его снимает
        if (/KCH_BackgroundVoice/i.test(String(p[0]))) {
            if (/^PlayBGV/i.test(String(p[1]))) {
                const hit = ctx && ctx.audio && args.name ? ctx.audio('bgv', String(args.name)) || ctx.audio('voice', String(args.name)) : null;
                const loop = !(args.loop === 'false' || args.loop === false);
                if (hit) rec({ k: 'snd', kind: loop ? 'vloop' : 'voice', f: hit.rel, vol: num(args.volume, 90), pitch: num(args.pitch, 100), pan: num(args.pan, 0) });
            } else if (/^Stop/i.test(String(p[1]))) rec({ k: 'stop', kind: 'voice', fade: 0 });
            return;
        }
        // BasicMapVoice_MZ: «PlayByIndex» — голос номер Index из data/MapVoice.json в папке FolderNumber (ctx.mapVoice), «SetFolder» — папка
        // для кодов «\Z[n]» в репликах
        if (/BasicMapVoice/i.test(String(p[0])) && ctx && ctx.mapVoice) {
            if (p[1] === 'SetFolder') st.vcFolder = Number(args.FolderNumber) || 0;
            else if (p[1] === 'PlayByIndex') mapVoice(argNum(args.Index), args.FolderNumber === undefined || args.FolderNumber === '' ? st.vcFolder : Number(args.FolderNumber));
            else if (p[1] === 'StopVoice') rec({ k: 'stop', kind: 'voice', fade: 0 });
            return;
        }
        if (p[0] === 'SimpleVoice') {
            if (p[1] === 'PLAY_VOICE') voice(args.name, { volume: argNum(args.volume), pitch: argNum(args.pitch), pan: argNum(args.pan) }, args.loop === 'true' || args.loop === true, argNum(args.channel));
            else if (/^STOP_(ALL_)?VOICES?$/.test(p[1])) rec({ k: 'stop', kind: 'voice', fade: 0 });
            return;
        }
        // Плагины, которые убирают или меняют картинки: смена старой на новую (advanced_pictures «transition»), «разбить»,
        // «стереть»; привязка картинок к родителю — они уходят вместе с ним
        const id = (v) => argNum(v);
        // «transition»: старая гаснет до прозрачности 0, новая проявляется до 255 (обе остаются на своих номерах — следующий переход
        // ведёт обратно), с «ждать» — игра стоит столько же. Каждый переход — свой экран сценария. Раньше старую стирали вместе с её
        // лицом, а новая так и стояла прозрачной: одна склейка на всю сцену (Seven Keys, «feeding Mouth ToMouth»)
        if (args.oldPictureId !== undefined && args.newPictureId !== undefined) {
            const was = st.pics.get(id(args.oldPictureId));
            const now = st.pics.get(id(args.newPictureId));
            if (!was && !now) return;
            if (was) movePic(id(args.oldPictureId), was.o, undefined, undefined, was.zx, was.zy, 0);
            if (now) movePic(id(args.newPictureId), now.o, undefined, undefined, now.zx, now.zy, 255);
            const n = Number(args.duration);
            note(/^(true|1)$/i.test(String(args.waitForCompletion)) && n > 0 ? n : 0);
            return;
        }
        if (/attach/i.test(p[1]) && args.parentId !== undefined) {
            const kids = (safeJson(args.childrenIds) || []).map(id).filter(Number.isFinite);
            if (kids.length) st.kids.set(id(args.parentId), [...new Set([...(st.kids.get(id(args.parentId)) || []), ...kids])]);
            return;
        }
        // Стирает картинку только команда «про картинку»: «shatterPicture», «erasePicture», «ピクチャ消去» — не «clearEffect»
        const pid = args.pictureId ?? args.pictureNumber ?? args.picId;
        if (pid !== undefined && /pic|ピクチャ/i.test(p[1]) && /shatter|erase|delete|remove|clear|消去|削除/i.test(p[1]) && !/event|filter|call|common/i.test(p[1])) { erase(id(pid)); return; }
        // «Стереть картинки с…по» (DarkPlasma_ErasePictures {start, end}): каждый номер диапазона, пустой край — 1 и 100, как
        // у плагина по умолчанию. Без диапазона в аргументах команда не наша («clearPictures» у PictureMessage чистит портреты
        // окна, а не экран). Иначе окно сайта (Amber Lane) так и висело поверх всех кадров сцены после «закрыть сайт»
        const range = /pic|ピクチャ/i.test(p[1]) && /erase|delete|remove|clear|消去|削除/i.test(p[1]) && !/event|filter|call|common/i.test(p[1])
            ? ERASE_RANGE.find(([a, b]) => args[a] !== undefined || args[b] !== undefined) : null;
        if (range) {
            const edge = (v, d) => (v === undefined || String(v).trim() === '' ? d : argNum(v));
            const lo = edge(args[range[0]], 1);
            const hi = edge(args[range[1]], 100);
            // Не перебираем все номера (бывает «1…9999»): стираем то, что под ними есть, — картинки сцены, оставленные
            // страницами, их номера и носители Spine; erase() пустого номера сделал бы то же самое
            const nums = [...st.pics.keys(), ...st.stuck.keys(), ...st.spHost.keys(), ...st.comp.keys(), ...[...st.par.values()].flatMap((pr) => [...pr.slots])];
            if (Number.isFinite(lo) && Number.isFinite(hi)) for (const n of new Set(nums)) if (n >= lo && n <= hi) erase(n);
            return;
        }
        if (p[0] === 'PictureAnimation') {
            if (p[1] === 'INIT') paInit(argNum(args.cellNumber), argNum(args.frameNumber), args.direction, argNum(args.fade));
            else if (p[1] === 'START') {
                paStart(argNum(args.pictureNumber), args.loop === 'true' || args.loop === true, argNum(args.animationType), safeJson(args.customPattern));
                const q = st.pics.get(argNum(args.pictureNumber));
                if ((args.wait === 'true' || args.wait === true) && q && q.anim) snap(q.anim.wait, false, false, animSpan(q));
            }
            else if (p[1] === 'STOP') paStop(argNum(args.pictureNumber), args.force === 'true' || args.force === true);
            else if (p[1] === 'LINK_SOUND') paLink(argNum(args.cellNumber), safeObj(args.se));
            else if (p[1] === 'SET_CELL') setCell(argNum(args.pictureNumber), argNum(args.cellNumber));
            return;
        }
        const csv = csvDialog(c);
        if (csv) {
            // Рамку окна (pictureName) плагин ставит на номер pictureId ещё до реплики и стирает после неё: картинки,
            // что была на этом номере, уже нет. Саму рамку не рисуем — это окно, не сцена
            const slot = Number(csv.pictureId || 95);
            if (csv.pictureName && st.pics.has(slot)) erase(slot);
            const hit = ctx && ctx.texts && ctx.texts.dialog ? ctx.texts.dialog(String(csv.csvFile || ''), csv.dialogId) : null;
            if (hit) {
                const lines = hit.lines.map(String);
                while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
                // Кадр под репликой — как под «Показать текст»: игра, что говорит только этим плагином, иначе не даёт ни одной точки
                // кадра, и спрайты между репликами остаются голыми файлами в альбоме картинки. Тот же экран, что в прошлом кадре,
                // нового кадра не даёт (push склеивает подряд одинаковые). Разворот чужого события (c.ext) — как у 101, без кадра
                say(lines, hit.name, !c.ext);
            } else if (!c.ext) snap(0, true);   // таблицы нет — кадры те же, что с ней: альбомы от CSV не зависят
            for (const v of Object.values(args)) if (typeof v === 'string') mention(v);
            return;
        }
        const pick = galgeChoice(c);
        if (pick) {
            // Варианты за выключенным переключателем игра прячет; переключатель, которого не знаем, — показываем
            const open = pick.choices.filter((x) => { const sw = Number(x.switchId || 0); return sw === 0 || (Number.isFinite(sw) && st.sw.get(sw) !== false); });
            const o = open.map((x) => String(x.label ?? ''));
            if (o.length) {
                say(pick.text.trim() ? pick.text.split('\n') : [], '', false);
                // Ответ плагин кладёт в переменную (variableNumber): номер варианта среди видимых с 1 или его resultNumber, дальше идут
                // «Если переменная = …». Своих веток у команды нет — у выбора номер (c), пустая пара меток opt/join сразу за ним, а
                // ветка варианта — весь остаток сцены (analyze: прогон с force, «до конца»). В прогоне варианта переменная — его
                // ответ; в главном её не трогаем: так альбомы игры остались прежними (замер на Tidewater Quest). Главный вариант — первый
                let ck = null;
                if (where && !st.alt && !quiet && !c.ext && cmds && at >= 0) {
                    const place = cmds === list ? where : env.ceOf ? env.ceOf.get(cmds) : null;
                    if (place) {
                        const base = `${place}:${gameIndex(cmds, at)}`;
                        const n = occ.get(base) || 0;
                        occ.set(base, n + 1);
                        ck = n ? `${base}#${n}` : base;
                    }
                }
                const f = ck && env.force ? env.force.get(ck) : undefined;
                const k = Number.isInteger(f) && f >= 0 && f < o.length ? f : 0;
                const slot = Number(args.variableNumber);
                if (k === f && Number.isInteger(slot) && slot > 0) {
                    const v = Number(open[k].resultNumber || 0) !== 0 ? Number(open[k].resultNumber) : k + 1;
                    setVar(slot, v);
                    syncRange('v', slot, slot);
                }
                // i — как раньше, «не знаем»: главный вариант (g — пока первый) analyze ставит, только если у выбора будут ветки
                if (!rec({ k: 'choice', o, i: -1, ...(ck ? { c: ck, g: k } : {}), ...cast(o) })) ck = null;
                if (ck) {
                    choiceAt.set(ck, { cmds, branches: null, galge: true });
                    putMark({ k: 'opt', c: ck, n: k, r: refused });
                    putMark({ k: 'join', c: ck, r: refused });
                }
            }
            for (const v of Object.values(args)) if (typeof v === 'string') mention(v);
            return;
        }
        // Реплика через плагин (лог боя «BattleLogOutput», всплывающий текст): кадр под ней — как под окном сообщения.
        // Иначе сцена, которая говорит только так (бои Wren and Lumi), не снимается ни одним кадром
        // Только команды лога и сообщений (BattleLogOutput, message, talk): у других «text» — подпись кнопки, подсказка или
        // надпись-картинка (TextPicture у Rust Peak), это не реплика
        if (/log|message|talk|msg|メッセージ|ログ/i.test(`${p[0]} ${p[1]}`) && !/pic|ピクチャ/i.test(`${p[0]} ${p[1]}`) && Object.entries(args).some(([k, v]) => /^(message|text|msg|mes)$/i.test(k) && typeof v === 'string' && v.trim())) snap(0, true);
        missSound(`${p[0]} ${p[1]}`);
        for (const v of Object.values(args)) if (typeof v === 'string') mention(v);
    };
    // Кадр листа — номер по модулю числа кадров (так считает сам плагин)
    const setCell = (n, cell) => {
        const q = st.pics.get(Number(n));
        if (!q || !q.anim || !Number.isFinite(cell)) return;
        q.cell = ((Math.round(cell) % q.anim.cells) + q.anim.cells) % q.anim.cells;
        q.anim.endCell = undefined;
        changed();
    };
    // Звук события: имя, которого нет среди файлов игры, пропускаем. Пустое имя у музыки — «остановить»
    const num = (v, d) => (Number.isFinite(Number(v)) && v !== '' && v !== undefined ? Number(v) : d);
    const sound = (kind, a) => {
        if (!ctx || !ctx.audio || !a || typeof a !== 'object') return;
        if (!a.name) { if (kind === 'bgm' || kind === 'bgs') rec({ k: 'stop', kind, fade: 0 }); if (kind === 'bgm') st.bgmNow = null; return; }
        const hit = ctx.audio(kind, String(a.name));
        if (!hit) return;
        const step = { k: 'snd', kind: hit.voice ? 'voice' : kind, f: hit.rel, vol: num(a.volume, 90), pitch: num(a.pitch, 100), pan: num(a.pan, 0) };
        if (step.kind === 'bgm') st.bgmNow = step;
        rec(step);
    };
    const audio = (code, a) => sound(AUDIO_KIND[code], a);
    // Голос плагина (SimpleVoice): файл — в audio/voice; loop — вздохи или дыхание по кругу на своём канале, пока его не остановят
    // shortcut: папку плагина (параметр «FolderName») не читаем — ищем в voice, потом в se; своя папка у игры — голоса нет
    const voice = (name, a, loop, ch) => {
        if (!ctx || !ctx.audio || !name) return;
        const hit = ctx.audio('voice', String(name)) || ctx.audio('se', String(name));
        if (hit) rec({ k: 'snd', kind: loop ? 'vloop' : 'voice', f: hit.rel, vol: num(a.volume, 90), pitch: num(a.pitch, 100), pan: num(a.pan, 0), ...(loop && num(ch, 0) ? { ch: num(ch, 0) } : {}) });
    };
    // Неузнанная команда плагина про звук (BGM, BGS, голос, SE): звука в сцене не будет — считаем по командам, сборка пишет в журнал
    const SOUND_WORD = /bgm|bgs|bgv|voice|ボイス|sound|audio|(?:^|[_\s])se(?:$|[_\s])|playse/i;
    const missSound = (name) => {
        if (!ctx || !ctx.soundMiss || st.alt || quiet || !SOUND_WORD.test(String(name))) return;
        const key = String(name).trim().slice(0, 60);
        ctx.soundMiss.set(key, (ctx.soundMiss.get(key) || 0) + 1);
    };
    // Голос кодом «\m[папка]\z[номер]» в скрипте или в реплике (North Ridge, A Hollow Lane): файл audio/se/voice/<папка>/<номер>.
    // Папка — числом при BasicMapVoice_MZ (ctx.mapVoice): тогда номер — строка data/MapVoice.json (Ivy Lane)
    const codeVoice = (text) => {
        if (!ctx || !ctx.audio) return;
        let folder = null;
        for (const m of String(text).matchAll(/\\([mz])\[([^\]\\/]*)\]/gi)) {
            if (m[1].toLowerCase() === 'm') { folder = m[2]; if (ctx.mapVoice && /^\d+$/.test(m[2])) st.vcFolder = Number(m[2]); continue; }
            if (!/^\d+$/.test(m[2])) continue;
            if (ctx.mapVoice && (folder === null || /^\d+$/.test(folder))) { mapVoice(Number(m[2]), st.vcFolder); continue; }
            const hit = folder !== null ? ctx.audio('se', `voice/${folder}/${m[2]}`) : null;
            if (hit) rec({ k: 'snd', kind: 'voice', f: hit.rel, vol: 90, pitch: 100, pan: 0 });
        }
    };
    const mapVoice = (index, folder) => {
        const mv = ctx && ctx.mapVoice;
        const row = mv && Number.isInteger(index) ? mv.names[index] : null;
        if (!row || !row.name) return;
        const hit = ctx.audio(mv.kind, `${mv.base}${String(Number(folder) || 0).padStart(3, '0')}/${row.name}`);
        if (hit) rec({ k: 'snd', kind: 'voice', f: hit.rel, vol: num(row.volume, 90), pitch: num(row.pitch, 100), pan: num(row.pan, 0) });
    };
    // Звук своей функцией игры «playSe('папка', 'файл', громкость, высота)» (Moss Valley): файл audio/se/<папка>/<файл>, если он есть
    const folderSe = (folder, file, vol, pitch) => {
        const hit = ctx && ctx.audio ? ctx.audio('se', `${folder}/${file}`) : null;
        if (hit) rec({ k: 'snd', kind: hit.voice ? 'voice' : 'se', f: hit.rel, vol: num(vol, 90), pitch: num(pitch, 100), pan: 0 });
    };
    // Звук из скрипта: «AudioManager.playSe({name: "Ice1", volume: 60})». Имя — только строкой: переменную не знаем
    const AM_KIND = { playSe: 'se', playStaticSe: 'se', playBgm: 'bgm', playBgs: 'bgs', playMe: 'me' };
    const scriptSound = (fn, args) => {
        const arg = args[0] || '';
        if (/^stop(Bgm|Bgs)$/.test(fn) || /^fadeOut(Bgm|Bgs)$/.test(fn)) { rec({ k: 'stop', kind: fn.slice(-3).toLowerCase(), fade: fn.startsWith('fade') ? num(arg, 0) : 0 }); return; }
        const field = (k) => new RegExp(`(?:^|[{,\\s])["']?${k}["']?\\s*:\\s*(?:(["'\`])((?:[^\\\\]|\\\\.)*?)\\1|(-?\\d+(?:\\.\\d+)?)(?![\\w.]))`).exec(arg);
        const name = field('name');
        if (!name || name[2] === undefined) return;
        const a = { name: name[2], volume: field('volume')?.[3], pitch: field('pitch')?.[3], pan: field('pan')?.[3] };
        if (fn === 'playVoice') voice(a.name, a, false); else sound(AM_KIND[fn], a);
    };
    // Затемнение экрана: «украшение» — шаг fx fade в цвете игры (c), у команд 221/222 за ним пауза. Экран до него записывается
    // тоже на счёт украшений: иначе сцена, полная затемнений, вытеснила бы из сценария реплики
    const fade = (out, n, wait) => {
        extra++;
        note();
        rec({ k: 'fx', t: 'fade', o: out ? 1 : 0, n, ...(st.fadeColor ? { c: st.fadeColor } : {}) });
        if (wait) note(n);
        extra--;
    };
    // Звук кадра, заказанный «PA_SOUND n» перед командой «Звук SE»: эта команда звук не играет, он уходит анимации
    const paReserve = (a) => {
        const at = st.paSoundAt;
        st.paSoundAt = 0;
        const hit = ctx && ctx.audio && a && typeof a === 'object' && a.name ? ctx.audio('se', String(a.name)) : null;
        if (hit) st.paSounds[at] = { f: hit.rel, vol: num(a.volume, 90), pitch: num(a.pitch, 100), pan: num(a.pan, 0) };
    };
    // Цепочка вызовов после головы: «.setSkeleton('a').setAnimation(0, 'b')» → [{ name, args (текст) }]
    const chainOf = (str, at) => {
        const out = [];
        for (;;) {
            const m = /^\s*\.\s*([A-Za-z_$][\w$]*)\s*\(/.exec(str.slice(at));
            if (!m) return out;
            const start = at + m[0].length;
            const args = callArgs(str, start);
            out.push({ name: m[1], args: args.length === 1 && !args[0].trim() ? [] : args });
            at = start + args.join(',').length + 1;
        }
    };
    const sval = (x) => evaluate(tokenize(String(x ?? '')), st);
    const sknown = (v) => (typeof v === 'string' ? !v.includes(WILD) : v !== UNKNOWN);
    // Новый список анимаций слоя: неизвестное или неназванное имя не меняет ничего, даже счётчик
    const setAnim = (l, list, loop, q) => {
        if (!list.length || list.some((x) => typeof x.n !== 'string' || !sknown(x.n) || !x.n)) return;
        l.a = list.map((x) => x.n);
        l.ats = list.some((x) => x.ts !== 1) ? list.map((x) => x.ts) : undefined;
        l.loop = loop; l.q = q; l.t = ++tick;
    };
    // Аргументы setAnimation у PictureSpine и PictureLive2D: (дорожка, имя | [список], порядок?, continue|reset|none, прерывать?).
    // Список «[a, b/times=2,timeScale=1.5]»: каждая — столько раз, сколько записано (не больше 8)
    const animArgs = (a, args) => {
        const arr = /^\s*\[/.test(args[1] || '');
        const items = arr ? callArgs(args[1].trim(), 1).map(sval) : [a[1]];
        const rest = a.slice(2);
        const cont = (arr ? rest[1] : rest[0]) || 'continue';
        const inter = arr ? rest[2] : rest[1];
        const list = [];
        for (const it of items) {
            if (typeof it !== 'string') { list.push({ n: it, ts: 1 }); continue; }
            const [nm, opts = ''] = `${it}/`.replace(/ +/g, '').split('/');
            const times = Math.min(8, Number((/times=(\d+)/i.exec(opts) || [])[1]) || 1);
            const ts = Number((/timeScale=(\d+\.?\d*)/i.exec(opts) || [])[1]) || 1;
            for (let k = 0; k < times; k++) list.push({ n: nm, ts });
        }
        return { list, loop: cont !== 'none', q: !(inter === true || inter === 'true') };
    };
    const SPINE_HEAD = /^(?:window\s*\.\s*)?(CreateSAnim|SAnim|RemoveSAnim)\s*\(|^\$gameScreen\s*\.\s*spine\s*\(/;
    // Оператор Spine: PKD Spine2DPlayer (CreateSAnim, SAnim, RemoveSAnim) и PictureSpine ($gameScreen.spine(n)); дорожка 0.
    // Ответ — оператор ли это Spine. Строка дальше идёт прежним разбором: её названия остаются упоминаниями картинок
    const spineScript = (str) => {
        const m = hasSpines && SPINE_HEAD.exec(str);
        if (!m) return false;
        const raw = callArgs(str, m[0].length);
        let id, l;
        if (m[1]) {
            const name = sval(raw[0]);
            if (typeof name !== 'string' || !sknown(name)) return true;
            id = `kd:${name}`;
            if (m[1] === 'RemoveSAnim') { dropLayer(id); return true; }
            if (m[1] === 'CreateSAnim') {
                l = newLayer(spineSet(sval(raw[1])));
                l.x = raw[2] === undefined ? 0 : sval(raw[2]); l.y = raw[3] === undefined ? 0 : sval(raw[3]); l.kd = true;
                st.sp.set(id, l); st.spGone.delete(id);
                if (l.set && !depthNow) ownSpine.add(l.set);
            } else l = st.sp.get(id) || back(id);
        } else {
            let n = sval(raw[0]);
            // Номер — переменная, которую потеряли (общее событие не открыли): слой с тем же выражением, иначе слой на картинке один
            if (typeof n !== 'number') {
                n = byRef(raw[0]);
                if (n === undefined) {
                    const own = [...st.sp.values()].filter((x) => x.pic !== undefined && !x.l2);
                    if (own.length !== 1) return true;
                    n = own[0].pic;
                }
            }
            id = `p${n}`;
            l = st.sp.get(id) || back(id);
            if (!l) { l = newLayer(null); l.pic = n; st.sp.set(id, l); }
            if (!/^\d+$/.test(norm(raw[0]))) l.ref = norm(raw[0]);
        }
        if (!l) return true;
        for (const { name, args } of chainOf(str, m[0].length + raw.join(',').length + 1)) {
            const a = args.map(sval);
            const numOr = (v, d) => (v === undefined ? d : typeof v === 'number' ? v : NaN);
            if (l.kd) {
                if (name === 'setPosition' || name === 'moveTo') { l.x = numOr(a[0], 0); l.y = numOr(a[1], 0); }
                else if (name === 'moveBy') { l.x += numOr(a[0], 0); l.y += numOr(a[1], 0); }
                else if (name === 'setScale') { const x = numOr(a[0], 1); l.sc = [x, numOr(a[1], x)]; }
                else if (name === 'setAnimation' || name === 'addAnimation') {
                    const track = name === 'setAnimation' ? a[3] : a[4];
                    if (track !== undefined && track !== 0) continue;
                    // «add» сразу после «set» (до реплики или паузы) — продолжение того же списка: step_4 один раз, потом step_5 по кругу
                    if (name === 'addAnimation' && l.fresh && typeof a[0] === 'string' && sknown(a[0]) && a[0]) { l.a = [...l.a, a[0]].slice(-8); l.loop = a[1] === true; l.t = ++tick; }
                    else setAnim(l, [{ n: a[0], ts: 1 }], a[1] === true, name === 'addAnimation');
                    l.fresh = true;
                }
                else if (name === 'stopAnimation') { l.a = []; l.t = ++tick; }
                else if (name === 'setSkin') l.skin = typeof a[0] === 'string' && sknown(a[0]) && a[0] ? [a[0]] : [];
                else if (name === 'setTimeScale') l.ts = numOr(a[0], 1);
                else if (name === 'setAlpha') l.op = Math.round(numOr(a[0], 1) * 255);
                else if (name === 'fadeIn') l.op = 255;
                else if (name === 'fadeOut') { if (a[1] === true) { dropLayer(id); return true; } l.op = 0; }
                else if (name === 'remove') { dropLayer(id); return true; }
            } else if (name === 'setSkeleton') {
                const set = spineSet(a[0]);
                const keep = { pic: l.pic, ref: l.ref };
                Object.assign(l, newLayer(set), keep);
                if (set && !depthNow) ownSpine.add(set);
            } else if (name === 'setAnimation') {
                if (a[0] !== 0) continue;
                const an = animArgs(a, args);
                setAnim(l, an.list, an.loop, an.q);
            }
            else if (name === 'setSkin') l.skin = a.filter((x) => typeof x === 'string' && sknown(x) && x);
            else if (name === 'setTimeScale') l.ts = numOr(a[0], 1);
            else if (name === 'setScale') l.sc = [numOr(a[0], 1), numOr(a[1], numOr(a[0], 1))];
            else if (name === 'setOffset') l.off = [numOr(a[0], 0), numOr(a[1], 0)];
            else if (name === 'setVisible') l.hide = a[0] === false;
        }
        return true;
    };
    // --- Live2D: PictureLive2D ($gameScreen.live2d(n).цепочка, модель на картинке-носителе) и Live2DInterfaceMZ (команды 357,
    // модель по имени). Слои — те же st.sp, что у Spine (носитель, развилки, off), шаг — l2d. Модели — только из ctx.l2d
    // (галерея нашла их в списке плагина игры); имя движения из события переводим в имя движения альбома модели.
    // Не берём: дорожки выше нулевой (позы, глаза, одежда), смеси, лип-синк и голос по громкости
    const L2D_HEAD = /^\$gameScreen\s*\.\s*live2d\s*\(/;
    const l2dKey = (m) => m.model.replace(/^img\/live2d\//i, '').replace(/\.model3\.json$/i, '').toLowerCase();
    // Имя из setModel — хвост пути «папка/имя» в списке плагина (так игра и ищет: «(?:^|/)имя$»); точное совпадение первее
    const l2dPic = (raw) => {
        if (typeof raw !== 'string' || !sknown(raw)) return null;
        const name = raw.trim().toLowerCase().replace(/\.model3\.json$/, '');
        if (!name) return null;
        const own = ctx.l2d.filter((m) => m.via === 'pic');
        return own.find((m) => l2dKey(m) === name) || own.find((m) => l2dKey(m).endsWith(`/${name}`)) || null;
    };
    const l2dByModel = (set) => ctx.l2d.find((m) => m.model === set);
    // Имя движения из события → имя движения альбома: «Name» из model3.json, «Группа + номер с 1 из двух цифр» (Idle01), у новых
    // версий плагина ещё имя файла
    const l2dMotion = (m, n) => {
        if (typeof n !== 'string' || !sknown(n)) return null;
        const hit = m.motions.find((x) => x.i >= 0 && (x.mname === n || `${x.group}${String(x.i + 1).padStart(2, '0')}` === n)) || m.motions.find((x) => x.i >= 0 && x.base === n);
        return hit ? hit.name : null;
    };
    // Метка движения Live2DInterfaceMZ («m-22») → список «Idle_22, Idle_23» из параметров плагина → движения группы по номеру с 1
    const l2dTag = (m, tag) => {
        const out = [];
        for (const part of String((m.tags && m.tags[String(tag).trim()]) || '').split(',')) {
            const mm = /^\s*(.*?)_(\d+)\s*$/.exec(part);
            const hit = mm && m.motions.find((x) => x.i === Number(mm[2]) - 1 && x.group === mm[1]);
            if (hit) out.push(hit.name);
        }
        return out;
    };
    const l2dLayer = (set) => ({ ...newLayer(set), l2: true, exp: '', col: 1, d: 0 });
    const l2dScript = (str) => {
        const m = L2D_HEAD.exec(str);
        if (!m) return false;
        const raw = callArgs(str, m[0].length);
        let n = sval(raw[0]);
        // Номер — потерянная переменная: слой с тем же выражением, иначе слой Live2D на картинках один
        if (typeof n !== 'number') {
            n = byRef(raw[0], true);
            if (n === undefined) {
                const own = [...st.sp.values()].filter((x) => x.pic !== undefined && x.l2);
                if (own.length !== 1) return true;
                n = own[0].pic;
            }
        }
        const id = `p${n}`;
        let l = st.sp.get(id) || back(id);
        if (!l) { l = l2dLayer(null); l.pic = n; st.sp.set(id, l); }
        if (!/^\d+$/.test(norm(raw[0]))) l.ref = norm(raw[0]);
        for (const { name, args } of chainOf(str, m[0].length + raw.join(',').length + 1)) {
            const a = args.map(sval);
            const numOr = (v, d) => (v === undefined ? d : typeof v === 'number' ? v : NaN);
            const model = l.set ? l2dByModel(l.set) : null;
            // setModel сбрасывает всё, что было на картинке: движения, выражение, цвет, сдвиг, масштаб (init в плагине)
            if (name === 'setModel') {
                const mo = l2dPic(a[0]);
                const keep = { pic: l.pic, ref: l.ref };
                Object.assign(l, l2dLayer(mo ? mo.model : null), keep);
                if (mo && !depthNow) ownSpine.add(mo.model);
            } else if (name === 'setAnimation') {
                if (a[0] !== 0 || !model) continue;
                const an = animArgs(a, args);
                // Имя, которого у модели нет, плагин бросает ошибкой; в сценарии его просто нет, остальные имена играют
                const list = an.list.map((x) => ({ ...x, n: l2dMotion(model, x.n) })).filter((x) => x.n);
                setAnim(l, list, an.loop, an.q);
            } else if (name === 'clearAnimation') { if (a[0] === 0) { l.a = []; l.ats = undefined; l.t = ++tick; } }
            else if (name === 'setExpression') l.exp = typeof a[0] === 'string' && sknown(a[0]) ? a[0] : '';
            else if (name === 'clearExpression') l.exp = '';
            else if (name === 'setTimeScale') l.ts = numOr(a[0], 1);
            else if (name === 'setScale') l.sc = [numOr(a[0], 1), numOr(a[1], numOr(a[0], 1))];
            else if (name === 'setOffset') l.off = [numOr(a[0], 0), numOr(a[1], 0)];
            else if (name === 'setVisible') l.hide = a[0] === false;
            // Цвет по умолчанию (четыре числа): прозрачность 0 прячет модель (так игра убирает и возвращает позу)
            else if (name === 'setColor' && a.length === 4) l.col = Math.max(0, Math.min(1, numOr(a[3], 1)));
            else if (name === 'playVoice') voice(typeof a[0] === 'string' ? a[0].replace(/^.*[\\/]/, '').replace(/\.\w+$/, '') : '', {}, false);
        }
        return true;
    };
    const l2dFace = (c, args) => {
        const mo = ctx.l2d.find((m) => m.via === 'if' && m.name === args.modelName);
        if (!mo) return;
        const id = `i:${args.modelName}`;
        let l = st.sp.get(id) || back(id);
        if (!l) {
            const d = mo.def || {};
            l = l2dLayer(mo.model);
            l.shown = false;
            l.x = Number.isFinite(d.x) ? d.x : 408; l.y = Number.isFinite(d.y) ? d.y : 320;
            l.sc = [0.2 * (Number.isFinite(d.k) ? d.k : 1), 0.2 * (Number.isFinite(d.k) ? d.k : 1)];
            st.sp.set(id, l);
        }
        const d = mo.def || {};
        if (c === 'show') l.shown = true;
        else if (c === 'hide') l.shown = false;
        else if (c === 'motion') {
            const names = String(args.motionName ?? '').split(/\s*,\s*/).flatMap((tag) => l2dTag(mo, tag));
            // Игра ставит очередь заново (прежние движения сметаются); петля — у последнего, если не «false»
            if (names.length) setAnim(l, names.map((n) => ({ n, ts: 1 })), String(args.loop) !== 'false', false);
        }
        else if (c === 'expression') l.exp = String(args.expressionName ?? '');
        else if (c === 'scale') { const k = argNum(args.scale); l.sc = [0.2 * k, 0.2 * k]; }
        else if (c === 'left' || c === 'middle' || c === 'right') { const x = d[c]; if (Number.isFinite(x)) l.x = x; }
        else if (c === 'pos') {
            // dur > 1: модель едет туда dur кадров игры. «wait» (игра стоит, пока едет) паузой не пишем: сцена листается по репликам,
            // а переезд идёт, пока читают
            l.x = argNum(args.x) || 0; l.y = argNum(args.y) || 0;
            const dur = Number(args.dur) || 0;
            l.d = dur > 1 ? dur : 0;
        }
    };
    // «if (…) {…} else {…}»: игра выполняет одну ветку. Условие знаем — идём по ней, не знаем — по первой (как «Если»
    // события с неизвестным условием); обе ветки подряд дали бы имя из двух кусков («…/sse_…/sse_0_r»), которого нет
    const script = (src) => {
        const b = ifBlock(src);
        if (!b) return scriptFlat(src);
        if (b.at) scriptFlat(src.slice(0, b.at));
        const v = evaluate(tokenize(b.cond), st);
        // Ложь — и известные 0, '', null: «if ($gameVariables.value(5)) {…} else {…}» при пятой, равной 0, идёт во вторую ветку
        const body = v === false || (sknown(v) && !v) ? b.b : b.a;
        if (body) script(body);
        script(src.slice(b.end));
    };
    // Номер слота в скрипте: известное число; неизвестное имя, что кончается цифрами («$layer18», «PIC_5»), — эти цифры (порты
    // кладут слои в такие переменные через eval); безымянное («i») — UNKNOWN
    const slotOf = (raw) => {
        const v = evaluate(tokenize(raw), st);
        if (typeof v === 'number') return v;
        const m = /^\s*[A-Za-z_$][\w$]*?(\d+)\s*$/.exec(raw);
        return m ? Number(m[1]) : UNKNOWN;
    };
    // Картинка через ручку: «$picture = screen.pictures[$layer4]» запоминает слот, «$picture.show(имя, o, x, y, zx, zy, op, b)» /
    // «.move(…)» / «.erase()» — как showPicture / movePicture / erasePicture (так же и с ручкой без переменной). Любой другой
    // метод (x(), setOpacity(), isVideoEnd()) картинок не меняет. Истина — строка разобрана
    const handleScript = (s) => {
        const val = (v, d) => (typeof v === 'number' ? v : d);
        const own = (str) => {
            const hm = HANDLE.exec(str);
            if (!hm) return null;
            const raw = callArgs(str, hm[0].length);
            return { slot: slotOf(raw[0]), rest: str.slice(hm[0].length + raw.join(',').length + 1) };
        };
        const am = /^(?:(?:var|let|const)\s+)?([A-Za-z_$][\w$]*)\s*=(?!=)\s*([\s\S]*)$/.exec(s);
        if (am) {
            const h = own(am[2]);
            if (h && !h.rest.trim()) { if (h.slot === UNKNOWN) st.hand.delete(am[1]); else st.hand.set(am[1], h.slot); return true; }
            st.hand.delete(am[1]);
            return false;
        }
        let h = own(s);
        if (!h) {
            const ref = /^([A-Za-z_$][\w$]*)\s*(?=\.)/.exec(s);
            if (!ref || !st.hand.has(ref[1])) return false;
            h = { slot: st.hand.get(ref[1]), rest: s.slice(ref[0].length) };
        }
        const cm = /^\s*\.\s*(show|move|erase)\s*\(/.exec(h.rest);
        if (!cm || h.slot === UNKNOWN) return true;
        const a = callArgs(h.rest, cm[0].length).map((x) => evaluate(tokenize(x), st));
        if (cm[1] === 'erase') erase(h.slot);
        else if (cm[1] === 'show') { if (typeof a[0] === 'string') showPic(h.slot, a[0], val(a[1], 0), val(a[2], 0), val(a[3], 0), val(a[4], 100), val(a[5], 100), val(a[6], 255), val(a[7], 0)); }
        else movePic(h.slot, val(a[0], 0), val(a[1], 0), val(a[2], 0), val(a[3], undefined), val(a[4], undefined), val(a[5], undefined));
        return true;
    };
    const reserved = [];
    const scriptFlat = (src) => {
        src = unrollCounterLoops(src, st);
        // Цепочка Spine с переносом строки («…setSkeleton('a')» и «.setAnimation(…)» — две строки 655) — одним оператором
        if (spiny && /\b(?:spine|live2d)\s*\(|SAnim\s*\(/.test(src)) src = src.replace(/\n\s*(?=\.\s*[A-Za-z_$])/g, '');
        for (let s of statements(src)) {
            // «if (…) действие», «for (…)» — условие не считаем, само действие — как есть
            for (let m; (m = /^(?:else\s+)?(?:if|for|while)\s*\(/.exec(s));) {
                const head = callArgs(s, m[0].length).join(',');
                s = s.slice(m[0].length + head.length + 1).trim();
            }
            s = s.replace(/^(?:else|try|do)\b\s*/, '');
            if (!s) continue;
            // Spine — в добавок к прежнему разбору, без «continue»: кадры, упоминания и остальной сценарий от него не зависят
            if (spiny && !spineDead) { try { if (!spineScript(s) && l2dOn) l2dScript(s); } catch { spineDead = true; } }
            let did = false;
            let m0;
            // «Стереть все картинки» (3 700 раз в 11 играх библиотеки)
            if (/\$gameScreen\s*\.\s*clearPictures\s*\(/.test(s)) { clearAll(); did = true; }
            if (!did && handleScript(s)) continue;
            // Общее событие по номеру, который знаем (в том числе из «20 + $gameVariables.value(2)» при известной переменной)
            if ((m0 = /^\$gameTemp\s*\.\s*reserveCommonEvent\s*\(/.exec(s))) {
                const id = evaluate(tokenize(callArgs(s, m0[0].length)[0] || ''), st);
                if (typeof id === 'number') reserved.push(id);
                continue;
            }
            for (const m of s.matchAll(/\$gameScreen\s*\.\s*(showPicture|movePicture|erasePicture)\s*\(/g)) {
                did = true;
                const rawArgs = callArgs(s, m.index + m[0].length);
                const a = rawArgs.map((x) => evaluate(tokenize(x), st));
                const n = typeof a[0] === 'number' ? a[0] : UNKNOWN;
                // PictureSpine: картинка-носитель скелета. Номер — выражение, которого не знаем, но то же, что у слоя, — она
                if (spiny) {
                    const hn = n !== UNKNOWN ? n : byRef(rawArgs[0]);
                    const fin = (v) => (typeof v === 'number' ? v : NaN);
                    if (hn !== undefined) {
                        if (m[1] === 'erasePicture') hostErase(hn);
                        else if (m[1] === 'showPicture') hostShow(hn, fin(a[3]), fin(a[4]), typeof a[5] === 'number' ? a[5] : 100, typeof a[6] === 'number' ? a[6] : 100, typeof a[7] === 'number' ? a[7] : 255);
                        else hostMove(hn, a[2] === undefined ? undefined : fin(a[2]), fin(a[3]), typeof a[4] === 'number' ? a[4] : undefined, typeof a[5] === 'number' ? a[5] : undefined, typeof a[6] === 'number' ? a[6] : undefined);
                    }
                }
                if (m[1] === 'erasePicture') {
                    // Номер — переменная цикла, которой не знаем («for (i…) erasePicture(i)»): это «стереть все»; другое
                    // неизвестное выражение — не трогаем ничего
                    const sl = n !== UNKNOWN ? n : slotOf(rawArgs[0] || '');
                    if (sl !== UNKNOWN) erase(sl);
                    else if (/^\s*[A-Za-z_$][\w$]*\s*$/.test(rawArgs[0] || '')) clearAll();
                    continue;
                }
                // Номер по переменной, которой не знаем («value(106) + 23»): переменную считаем нулём
                const named = n !== UNKNOWN ? n : slotOf(rawArgs[0] || '');
                const slot = named !== UNKNOWN ? named : Number(callArgs(s, m.index + m[0].length)[0].replace(/^[\s\S]*\+\s*(\d+)\s*$/, '$1')) || 0;
                const val = (v, d) => (typeof v === 'number' ? v : d);
                if (m[1] === 'showPicture') {
                    if (a[1] === UNKNOWN || typeof a[1] !== 'string') continue;
                    showPic(slot, a[1], val(a[2], 0), val(a[3], 0), val(a[4], 0), val(a[5], 100), val(a[6], 100), val(a[7], 255), val(a[8], 0));
                } else movePic(slot, val(a[1], 0), val(a[2], 0), val(a[3], 0), val(a[4], undefined), val(a[5], undefined), val(a[6], undefined));
            }
            if (did) continue;
            let m;
            // Затемнение скриптом: «startFadeOut(24)» без паузы; цвет затемнения плагина — «_fadeSprite.setColor(r, g, b)»
            if ((m = /\$gameScreen\s*\.\s*startFade(Out|In)\s*\(([^()]*)\)/.exec(s))) { const n = evaluate(tokenize(m[2]), st); fade(m[1] === 'Out', typeof n === 'number' && n > 0 ? Math.round(n) : FADE, false); continue; }
            if ((m = /\b_fadeSprite\s*\.\s*setColor\s*\(([^()]*)\)/.exec(s))) {
                const rgb = callArgs(m[1] + ')', 0).slice(0, 3).map((x) => evaluate(tokenize(x), st));
                st.fadeColor = rgb.length === 3 && rgb.every((v) => typeof v === 'number') && rgb.some(Boolean) ? rgb.map((v) => Math.max(0, Math.min(255, Math.round(v)))) : null;
                continue;
            }
            if ((m = /^AudioManager\s*\.\s*(play(?:Se|StaticSe|Bgm|Bgs|Me|Voice)|stop(?:Bgm|Bgs)|fadeOut(?:Bgm|Bgs))\s*\(/.exec(s))) { scriptSound(m[1], callArgs(s, m[0].length)); continue; }
            if ((m = /^playSe\s*\(\s*(['"])([^'"\\/]+)\1\s*,\s*(['"])([^'"\\]+)\3\s*(?:,\s*(\d+)\s*)?(?:,\s*(\d+)\s*)?\)/.exec(s))) { folderSe(m[2], m[4], m[5], m[6]); continue; }
            if ((m = /^\$game(Variables|Switches)\s*\.\s*setValue\s*\(/.exec(s))) {
                const [k, v] = callArgs(s, m[0].length).map((x) => evaluate(tokenize(x), st));
                if (typeof k === 'number') {
                    if (m[1] === 'Variables') setVar(k, v);
                    else if (typeof v === 'boolean') st.sw.set(k, v); else st.sw.delete(k);
                }
                continue;
            }
            if ((m = /^this\s*\.\s*wait\s*\(\s*(\d+)\s*\)$/.exec(s))) { snap(Number(m[1])); continue; }
            // Имя героя скриптом: известное — запоминаем, любое другое прикосновение к имени — забываем все. Дальше
            // строка идёт как обычно (названия картинок в ней остаются упоминаниями)
            if ((m = /^\$gameActors\s*\.\s*actor\s*\(([^()]*)\)\s*\.\s*setName\s*\(([\s\S]*)\)$/.exec(s))) {
                const id = evaluate(tokenize(m[1]), st);
                const name = evaluate(tokenize(m[2]), st);
                if (typeof id !== 'number') st.names.clear();
                else if (typeof name === 'string' && !name.includes(WILD)) st.names.set(id, name);
                else st.names.delete(id);
            } else if (/setName\s*\(|\._name\b/.test(s)) st.names.clear();
            // Порт кладёт номера слоёв в переменные через eval («eval(`$layer${n} = i`)»): без этого слой берёт цифры из конца имени
            // («$layer5» — номер 5) и встаёт под подложкой, что игра положила номером 71
            if ((m = /^eval\s*\(\s*`([^`]*)`\s*\)$/.exec(s))) {
                const t = evaluate(tokenize(`\`${m[1]}\``), st);
                const am2 = typeof t === 'string' && !t.includes(WILD) ? /^\s*([A-Za-z_$][\w$]*)\s*=(?!=)\s*([\s\S]+)$/.exec(t) : null;
                const v2 = am2 ? evaluate(tokenize(am2[2]), st) : UNKNOWN;
                if (am2 && typeof v2 === 'number') { st.js.set(am2[1], v2); continue; }
            }
            if ((m = /^(?:(?:var|let|const)\s+)?([A-Za-z_$][\w$]*)\s*(\+=|-=|=(?!=))\s*([\s\S]+)$/.exec(s))) {
                const v = evaluate(tokenize(m[3]), st);
                const was = st.js.has(m[1]) ? st.js.get(m[1]) : UNKNOWN;
                const next = m[2] === '=' ? v : m[2] === '+=' ? (typeof was === 'string' || typeof v === 'string' ? (was === UNKNOWN ? WILD : String(was)) + (v === UNKNOWN ? WILD : String(v)) : typeof was === 'number' && typeof v === 'number' ? was + v : UNKNOWN)
                    : typeof was === 'number' && typeof v === 'number' ? was - v : UNKNOWN;
                if (next === UNKNOWN) st.js.delete(m[1]); else st.js.set(m[1], next);
                if (typeof v === 'string') mention(v);
                continue;
            }
            if ((m = /^([A-Za-z_$][\w$]*)\s*(\+\+|--)$/.exec(s))) {
                const was = st.js.get(m[1]);
                if (typeof was === 'number') st.js.set(m[1], was + (m[2] === '++' ? 1 : -1)); else st.js.delete(m[1]);
                continue;
            }
            // PKD_VPlayer — побочным действием: строка дальше идёт как раньше
            if (s.includes('VAnim')) vanimScript(s);
            // Строки, которые совпадают с картинкой: сцене принадлежит, но не предзагрузка («ImageManager.loadPicture», «Galv.CACHE.load»)
            if (!/\b(?:load|reserve|preload|cache)\w*\s*\(/i.test(s)) for (const t of tokenize(s)) if (t.t === 'str') mention(t.v);
        }
    };
    const cond = (p) => {
        switch (p[0]) {
            case 0: return st.sw.has(p[1]) ? st.sw.get(p[1]) === (p[2] === 0) : null;
            case 1: {
                const a = varOf(p[1]);
                const b = p[2] === 0 ? p[3] : varOf(p[3]);
                // Строка без неизвестной части сравнивается так же, как в движке (`===`, `>=` …): иначе «Если v == 0» над
                // переменной со строкой вместо числа уходило бы в «первую ветку с картинками» и в общем событии терялось
                // Но переменная, в которую когда-либо клали число, а теперь лежит строка («номер характеристики», потом её название),
                // обходом не прослеживается: общее событие зовут по несколько раз, а число из-под вызова уже стёрто. Такая — неизвестная
                // Исключение — сравнение с нулём («выбрано ли что-то»: строку кладут скриптом, потом сбрасывают в 0): строка не равна 0 в любом случае
                const known = (v) => typeof v === 'number' || (typeof v === 'string' && !v.includes(WILD));
                if (!known(a) || !known(b) || (typeof a === 'string' && st.nums.has(p[1]) && b !== 0) || (p[2] !== 0 && typeof b === 'string' && st.nums.has(p[3]) && a !== 0)) return null;
                return [a === b, a >= b, a <= b, a > b, a < b, a !== b][p[4]] ?? null;
            }
            case 2: return st.self.has(p[1]) ? st.self.get(p[1]) === (p[2] === 0) : null;
            case 12: { const v = evaluate(tokenize(String(p[1] || '')), st); return typeof v === 'boolean' ? v : null; }
            default: return null;
        }
    };
    const clone = (from) => ({
        ...from,
        pics: new Map([...from.pics].map(([n, p]) => [n, { ...p, ...(p.anim ? { anim: { ...p.anim } } : {}), ...(p.movie ? { movie: { ...p.movie } } : {}) }])),
        kids: new Map([...from.kids].map(([n, k]) => [n, [...k]])), vids: new Map([...from.vids].map(([s, v]) => [s, { ...v, ...(v.nx ? { nx: { ...v.nx } } : {}) }])),
        vars: new Map(from.vars), nums: new Set(from.nums), sw: new Map(from.sw), self: new Map(from.self), js: new Map(from.js), names: new Map(from.names), rnd: new Map(from.rnd),
        paSounds: { ...from.paSounds },
        par: new Map([...from.par].map(([k, pr]) => [k, { ...pr }])), stuck: new Map(from.stuck), primed: new Set(from.primed), gone: new Set(from.gone),
        hand: new Map(from.hand), comp: new Map([...from.comp].map(([n, k]) => [n, [...k]])), sp: new Map([...from.sp].map(([n, l]) => [n, copyLayer(l)])), spHost: new Map([...from.spHost].map(([n, h]) => [n, { ...h }])),
        spGone: new Map([...from.spGone].map(([n, g]) => [n, { ...g, l: copyLayer(g.l), h: g.h ? { ...g.h } : null }])),
    });
    // Есть ли в ветке что-то про картинки: с неё и идём дальше, остальные ветки — вариантами
    const PIC_CODES = new Set([231, 232, 235, 117, 355, 356, 357]);
    const pictorial = (cmds, s, e) => { for (let i = s; i < e; i++) if (cmds[i] && PIC_CODES.has(cmds[i].code) && !cmds[i].ext) return true; return false; };
    // Игра пропускает ветку «Если», если известно, что условие ложно: имя героя другое или выпало другое число. told:
    // false — пропустила, true — пошла, null — не знаем. Только для «Если» с одной веткой (без «иначе»)
    const tell = (p, mem) => {
        if (p[0] === 4 && p[2] === 1 && st.names.has(p[1])) return st.names.get(p[1]) === String(p[3] ?? '');
        const n = mem && /^v\d+$/.test(mem.chain.key) ? Number(mem.chain.key.slice(1)) : -1;
        return n >= 0 && st.rnd.has(n) ? String(st.rnd.get(n)) === mem.val : null;
    };
    // Вырезать шаги по самому объекту (номера плывут, когда вырезают вложенные выборы); экран не режем никогда. Что вырезали —
    // в cuts, если сцена из-за этого останется без реплик и звука
    const cut = (list) => {
        const batch = [];
        for (const x of list) {
            const at = scenario.lastIndexOf(x);
            if (at >= 0) { scenario.splice(at, 1); batch.push([at, x]); if (inExt.has(x)) extRec--; else if (inDecor.has(x)) decor--; else if (inSide.has(x)) side--; else if (inMark.has(x)) marks--; }
        }
        if (batch.length) cuts.push(batch);
    };
    // Ветка пройдена: что из записанного ею (с шага at) игра не сыграла бы. told false — звук, вспышки и тряска, у веток
    // по имени — и реплики с паузами; их режем в конце всего выбора (пока не знаем, дошёл ли обход до подходящей ветки и
    // не отказали ли шагу из-за предела). Бросок: ветки с репликами и паузами оставляем как есть. Значение неизвестно —
    // у звуков, которые играют вместе (se, me), оставляем один, если во всех ветках он один и тот же, иначе ни одного
    const settle = (p, mem, solo, told, at, blinded, refusedAt) => {
        if (!solo || scenario.length <= at || (told === null && !mem)) return;
        const mine = scenario.slice(at);
        const instant = mine.every((x) => INSTANT.has(x.k));
        const gone = mine.filter((x) => !SCREEN.has(x.k));
        if (told === false) {
            if (instant) cut(gone);
            else if (p[0] === 4 && !mem) { if (refused === refusedAt) cut(gone); }
            else if (p[0] === 4) {
                const q = pend.get(mem.chain) || { steps: [], refusedAt };
                q.steps.push(...gone);
                pend.set(mem.chain, q);
            }
        } else if (told === null && instant && blind === blinded) {
            const snds = mine.filter((x) => x.k === 'snd' && OVERLAP.has(x.kind));
            if (!snds.length) return;
            const sig = JSON.stringify(snds.map((x) => [x.kind, x.f]));
            const h = heard.get(mem.chain);
            if (!h) { heard.set(mem.chain, { sig, steps: snds }); return; }
            if (h.sig !== sig && h.steps.length) { cut(h.steps); h.steps = []; }
            cut(snds);
        }
    };
    // Выбор кончился: отложенное режем, если обход дошёл до конца и ни одному шагу не отказали
    const flush = (chain) => {
        const q = pend.get(chain);
        if (q && refused === q.refusedAt) cut(q.steps);
        pend.delete(chain);
        heard.delete(chain);
    };
    const loopEnd = (cmds, i) => {
        const ind = cmds[i].indent || 0;
        for (let j = i + 1; j < cmds.length; j++) if (cmds[j] && cmds[j].code === 413 && (cmds[j].indent || 0) === ind) return j;
        return cmds.length;
    };
    // Цикл без выхода: в теле нет «Прервать цикл» своего уровня (113 во вложенном цикле прерывает только тот), «Прервать событие»
    // (115) и «Перейти к метке» (119: метка может стоять за циклом)
    const endless = (cmds, i, end) => {
        const inner = [];
        for (let j = i + 1; j < end; j++) {
            while (inner.length && j > inner[inner.length - 1]) inner.pop();
            const x = cmds[j];
            if (!x) continue;
            if (x.code === 115 || x.code === 119 || (x.code === 113 && !inner.length)) return false;
            if (x.code === 112) inner.push(loopEnd(cmds, j));
        }
        return true;
    };
    // --- Какие параллельные страницы идут. Знаем только то, что сцена поставила сама; чего не знаем — «нет». Внутри
    // разворота ExternMessage (sandbox > 0) страницы не включаем и не выключаем: он переменных сцены не трогает
    // Картинка сцены (CG, слой, анимация, кадр листа), а не интерфейс, значок или портрет
    const scenePic = (v) => !!(v.cell || v.seq || (ctx && ctx.kind && ['cg', 'layer', 'animation'].includes(ctx.kind(v.name)) && !NOT_CG.test(v.name)));
    const watchOf = (plist, own) => { const w = watched(plist, ces); return JSON.stringify([w.vars.map((n) => varOf(n) ?? null), w.sw.map((n) => st.sw.get(n) ?? null), own && w.self ? [...st.self] : 0]); };
    // Проход страницы в песочнице: её кадры (картинки сцены) со временем, пока состояние не повторилось или она не
    // выключила себя сама («один раз»). Пусто — не анимация или зависит от того, чего не знаем
    const cycleOf = (key, w, watch) => {
        const ck = `${key}\n${watch}`;
        if (cycles.has(ck)) return cycles.get(ck);
        let cyc = NO_CYCLE;
        try {
            const r = runList(w.list, ces, ctx, { init: { vars: st.vars, sw: st.sw, self: w.own ? st.self : null }, maxSteps: PAR_STEPS, strict: true, passes: ANIM_CELLS, gate: w.gate });
            if (!r.unsure) cyc = cycleFrom(r.scenario, scenePic, !!r.off) || NO_CYCLE;
        } catch { cyc = NO_CYCLE; }
        cycles.set(ck, cyc);
        return cyc;
    };
    // Страница выключилась: её картинки остаются, какими были (петля — какой кадр последний, не знаем: первый), пока сцена
    // не положит или не сотрёт свою. Не остаются — если время с её включения не шло или номер в тот же миг взяла сцена.
    // Номер, где картинка сцены сама кадр этой страницы, — primed: в альбоме остаётся картинка сцены
    const stopPage = (pr) => {
        const f = pr.ran && !pr.done ? pr.cyc.frames[rest(pr)] : null;
        if (f) {
            for (const v of f.pics) {
                if (st.gone.has(v.n)) continue;
                const own = st.pics.get(v.n);
                st.stuck.set(v.n, v);
                if (own && pr.names.has(`${v.n}:${own.name}`)) st.primed.add(v.n); else st.primed.delete(v.n);
            }
        }
    };
    // written — что сцена только что записала (s12, v5, self; null — всё): страница «один раз», что уже доиграла,
    // запускается снова, когда сцена снова ставит её условие
    const sync = (written = null, forced = false) => {
        if (!pars || sandbox) return;
        // Ничего не идёт, а записанное не входит в условия ни одной страницы — пересчитывать нечего (команд 121 и 122 в
        // сценах тысячи); перенос на карту (forced) и «всё стёрто» (written = null) считаем всегда
        if (written && !forced && !st.par.size && ![...parIds(pars)].some((x) => written.has(x))) return;
        const want = new Map();
        const battle = !!env.battle;
        for (const ce of pars.ce) {
            const key = `ce${ce.id}`;
            if (key === env.self || st.sw.get(ce.sw) !== true) continue;
            // В бою общие события «параллельно» не идут — только с плагином (NRP_BattleParallelCommon, BattleParallelEvent);
            // а плагин может держать событие только в бою (invalidOnMap)
            if (battle ? !(pars.battle && (pars.battle.all || pars.battle.ids.has(ce.id))) : !!(pars.battle && pars.battle.mapOff.has(ce.id))) continue;
            want.set(key, { list: ce.list, gate: (S) => S.sw.get(ce.sw) === true, ids: [`s${ce.sw}`], own: false });
        }
        // Страницы карты — только на карте (в бою события карты стоят): самая старшая страница события, чьи условия выполнены
        for (const ev of !battle && mapAt !== null ? pars.maps.get(mapAt) || [] : []) {
            const own = ev.id === env.ev && mapAt === env.map;
            const i = activePage(ev.pages, st, own);
            if (i < 0 || !ev.pages[i].list) continue;
            const key = `m${mapAt}e${ev.id}p${i}`;
            if (key === env.self) continue;
            want.set(key, { list: ev.pages[i].list, gate: (S) => activePage(ev.pages, S, own) === i, ids: ev.ids, own });
        }
        for (const [k, pr] of st.par) if (!want.has(k)) { stopPage(pr); st.par.delete(k); }
        for (const [k, w] of want) {
            const had = st.par.get(k);
            const watch = watchOf(w.list, w.own);
            const again = had && had.done && (!written || w.ids.some((x) => written.has(x)));
            if (had && had.watch === watch && !again) continue;
            // Варианты сцены (другие ветки) — без новых страниц, как и без анимаций
            if (st.alt || parRuns >= PAR_MAX) continue;
            parRuns++;
            const cyc = cycleOf(k, w, watch);
            const names = new Set(cyc.frames.flatMap((f) => f.pics.map((v) => `${v.n}:${v.name}`)));
            const slots = new Set(cyc.frames.flatMap((f) => f.pics.map((v) => v.n)));
            for (const n of slots) st.stuck.delete(n);
            st.par.set(k, { key: k, cyc, names, slots, watch, told: false, done: false, ran: false, clipped: false });
        }
    };
    // Песочница: страница выключила своё условие — игра её больше не крутит
    const gated = () => { if (env && env.gate && !sandbox && !env.gate(st)) halt = true; };
    // Что записала команда: «s12», «v5» в диапазоне [a, b] — проверка по номеру, не перечень («переменные 1–9999»). Когда ничего не
    // идёт, а в диапазоне нет условия ни одной страницы, пересчёта нет (в сценах таких команд тысячи, и почти все — не те)
    const syncRange = (pre, a, b) => {
        if (!pars || sandbox) return;
        if (!st.par.size) {
            const ids = parIds(pars);
            let hit = false;
            if (b - a < 64) { for (let k = a; k <= b && !hit; k++) hit = ids.has(`${pre}${k}`); } else for (const x of ids) if (x[0] === pre && Number(x.slice(1)) >= a && Number(x.slice(1)) <= b) hit = true;
            if (!hit) return;
        }
        sync({ has: (x) => x[0] === pre && Number(x.slice(1)) >= a && Number(x.slice(1)) <= b });
    };
    // Вызов общего события (117 и «$gameTemp.reserveCommonEvent(n)» скриптом): тот же обход, те же защиты от петли и глубины
    const callCe = (c, depth, alt) => {
        // В вариантах общее событие не открываем: так зовут сцены из комнаты воспоминаний — у них свой альбом
        const id = c.parameters[0];
        // Из CSV («:event[n]») открываем только то, что говорит или играет, и в песочнице: сцена не видит, что оно
        // сделало с картинками и переменными. Не открытое переменных не стирает и слепым не считается
        if (c.ext && !recordable.has(id)) return;
        if (!alt && depth < MAX_DEPTH && ces[id] && !seen.has(id)) {
            seen.add(id);
            const keep = c.ext ? clone(st) : null;
            // Заказ звука кадра («PA_SOUND») действует в том, кто его дал: общее событие его не получает
            const soundAt = st.paSoundAt;
            st.paSoundAt = 0;
            if (keep) sandbox++;
            walk(ces[id].list || [], 0, (ces[id].list || []).length, depth + 1, alt);
            if (keep) { sandbox--; st = keep; }
            st.paSoundAt = soundAt;
            seen.delete(id);
        } else if (ces[id] && !c.ext) {
            // Его не открыли — что оно поменяло в переменных, не знаем. Упёрлись только в глубину — забываем лишь то,
            // что оно (и вложенные) пишет: номер позы у сцены не должен пропадать из-за вызова в четвёртом ярусе
            if (!alt && depth >= MAX_DEPTH && !seen.has(id)) forgetWrites(st, ceWrites(ces, id));
            else { st.vars.clear(); st.sw.clear(); st.self.clear(); st.names.clear(); st.rnd.clear(); }
            blind++;
            if (strict) unsure = true;
            sync();
        }
    };
    const walk = (cmds, from, to, depth, alt) => {
        for (let i = from; i < to; i++) {
            const c = cmds[i];
            if (!c) continue;
            if (halt || trapped) return BREAK;
            // Команды разворота ExternMessage — на своём счёте; их голова (ext:'head') стоит за строку 401, которую заменила, и
            // считается как она. Реплики 101/401 из CSV не считаем вовсе
            if (sandbox || (c.ext && c.ext !== 'head')) {
                if (!(c.ext && (c.code === 101 || c.code === 401)) && ++extSteps > EXT_STEPS) { if (sandbox) return BREAK; continue; }
            } else if (++steps > maxSteps || count() >= MAX_FRAMES) return BREAK;
            const p = c.parameters || [];
            depthNow = depth;
            switch (c.code) {
                case 231: {
                    // Положение по переменным (тип 1): знаем значения — ставим, нет — левый верхний угол
                    const byVar = p[3] === 1;
                    const x = byVar ? Number(varOf(p[4])) || 0 : p[4];
                    const y = byVar ? Number(varOf(p[5])) || 0 : p[5];
                    showPic(p[0], p[1], p[2], x, y, p[6], p[7], p[8], Number(p[9]) || 0);
                    // Носитель PictureSpine: положение по переменной, которой не знаем, — NaN (слой без места, плеер вписывает его сам)
                    if (spiny) hostShow(p[0], byVar ? (typeof varOf(p[4]) === 'number' ? varOf(p[4]) : NaN) : Number(p[4]), byVar ? (typeof varOf(p[5]) === 'number' ? varOf(p[5]) : NaN) : Number(p[5]), p[6], p[7], p[8]);
                    break;
                }
                case 232: {
                    const byVar = p[3] === 1;
                    if (spiny) hostMove(p[0], byVar ? (typeof varOf(p[4]) === 'number' ? varOf(p[4]) : NaN) : Number(p[4]), byVar ? (typeof varOf(p[5]) === 'number' ? varOf(p[5]) : NaN) : Number(p[5]), p[6], p[7], p[8]);
                    if (!byVar) movePic(p[0], p[2], p[4], p[5], p[6], p[7], p[8]);
                    else if (typeof varOf(p[4]) === 'number' && typeof varOf(p[5]) === 'number') movePic(p[0], p[2], varOf(p[4]), varOf(p[5]), p[6], p[7], p[8]);
                    else movePic(p[0], p[2], undefined, undefined, p[6], p[7], p[8]);
                    // «Ждать завершения»: игра стоит, пока картинка едет или проявляется. Плеер показывает конечный вид и ждёт столько же
                    if (p[11] && Number(p[10]) > 0) note(Number(p[10]));
                    break;
                }
                // Тон, вспышка, тряска экрана — шагом для плеера; с «ждать завершения» — и паузой. Перед эффектом — экран,
                // каким его оставили команды до него: вспышка идёт по уже показанной картинке
                // Тон экрана красит только карту: под прозрачной фигурой пол — в этом тоне (камера); картинки остаются своими
                case 223: if (Array.isArray(p[0]) && p[0].length >= 3) setCam({ tone: p[0].slice(0, 4).map((v) => Number(v) || 0) }); note(); rec({ k: 'fx', t: 'tint', c: Array.isArray(p[0]) ? p[0].map(Number) : [0, 0, 0, 0], n: Number(p[1]) || 0 }); if (p[2] && Number(p[1]) > 0) note(Number(p[1])); break;
                case 224: note(); rec({ k: 'fx', t: 'flash', c: Array.isArray(p[0]) ? p[0].map(Number) : [255, 255, 255, 170], n: Number(p[1]) || 0 }); if (p[2] && Number(p[1]) > 0) note(Number(p[1])); break;
                case 225: {
                    // Направление тряски (a, градусы; 90 — вверх-вниз): на одну тряску — DirectivityShake где-то перед ней (st.shakeA),
                    // иначе — плагин игры (gallery.shakeAngle, ctx.shake). Вбок, как в движке, — без поля
                    const a = st.shakeA !== undefined ? st.shakeA : (ctx && ctx.shake) || 0;
                    st.shakeA = undefined;
                    note();
                    rec({ k: 'fx', t: 'shake', p: Number(p[0]) || 5, s: Number(p[1]) || 5, n: Number(p[2]) || 0, ...(a ? { a } : {}) });
                    if (p[3] && Number(p[2]) > 0) note(Number(p[2]));
                    break;
                }
                case 234: if (p[3] && Number(p[2]) > 0) note(Number(p[2])); break;
                case 235: erase(p[0]); break;
                case 101: {
                    // Песочница: страница с репликой — не петля картинок
                    if (strict) unsure = true;
                    // Реплика — строки окна как в игре (401), коды разбирает speech() уже при показе: перевод ищется по ним
                    const lines = [];
                    for (let j = i + 1; cmds[j] && cmds[j].code === 401; j++) lines.push(String(cmds[j].parameters?.[0] ?? ''));
                    // Голос кодом в самой реплике («\m[папка]\z[номер]», «\Z[n]» BasicMapVoice) — до неё: плеер играет его вместе с ней
                    if (!c.ext) codeVoice(lines.join('\n'));
                    // Реплика из CSV: кадра альбома под ней нет (иначе альбомы игры поменялись бы), только сценарий
                    if (c.ext) extSay++;
                    say(lines, p[4], !c.ext);
                    if (c.ext) extSay--;
                    break;
                }
                case 241: case 245: case 249: audio(c.code, p[0]); break;
                case 250: if (st.paSoundAt) paReserve(p[0]); else audio(c.code, p[0]); break;
                // Затемнение и появление экрана; новая карта (201) — новый слой экрана, цвет затемнения сбрасывается
                case 221: setCam({ dark: true }); fade(true, FADE, true); break;
                case 222: setCam({ dark: false }); fade(false, FADE, true); break;
                // Перенос на другую карту: её параллельные страницы, прежние — встают. По переменным (p[0] != 0) карту не знаем —
                // прежние гасим, новых не включаем
                case 201: {
                    st.fadeColor = null;
                    if (pars && !sandbox) { mapAt = p[0] === 0 ? p[1] : null; sync(new Set(), true); }
                    // Камера: прямо — карта и клетка; по переменным — если все три значения знаем
                    if (p[0] === 0) transferCam(p[1], Number(p[2]), Number(p[3]));
                    else { const [m, x, y] = [varOf(p[1]), varOf(p[2]), varOf(p[3])]; transferCam(typeof m === 'number' ? m : NaN, typeof x === 'number' ? x : NaN, typeof y === 'number' ? y : NaN); }
                    break;
                }
                // Место игрока (−1) прямо или по переменным; обмен местами с событием — место неточное
                case 203: {
                    if (p[0] !== -1) break;
                    if (p[1] === 0) locateCam(Number(p[2]), Number(p[3]));
                    else if (p[1] === 1 && typeof varOf(p[2]) === 'number' && typeof varOf(p[3]) === 'number') locateCam(varOf(p[2]), varOf(p[3]));
                    else vagueCam();
                    break;
                }
                case 204: scrollCam(p[0], Number(p[1]) || 0); break;
                case 205: if (p[0] === -1) routeCam(p[1]); break;
                // Фон боя (для кадров боя, W3-battleback) и параллакс карты: параллакс рисуется под тайлами пола
                case 283: setCam({ bb: [String(p[0] ?? ''), String(p[1] ?? '')] }); break;
                case 284: setCam({ par: { name: String(p[0] ?? ''), loopX: !!p[1], loopY: !!p[2] } }); break;
                case 242: case 246: rec({ k: 'stop', kind: c.code === 242 ? 'bgm' : 'bgs', fade: Number(p[0]) || 0 }); if (c.code === 242) st.bgmNow = null; break;
                // «Запомнить BGM» и «Вернуть BGM»: вернуть — та же музыка шагом (Oakshade: после сцены — музыка карты)
                case 243: st.bgmSaved = st.bgmNow || null; break;
                case 244: if (st.bgmSaved) rec({ ...st.bgmSaved }); break;
                case 230: snap(Number(p[0]) || 0); break;
                case 121: for (let k = p[0]; k <= p[1]; k++) st.sw.set(k, p[2] === 0); syncRange('s', p[0], p[1]); gated(); break;
                case 123: st.self.set(p[0], p[1] === 0); sync(new Set(['self'])); gated(); break;
                // Ввод числа, выбор предмета — переменную ставит игрок; данные места на карте (285) — игра
                case 103: case 104: case 285: st.vars.delete(p[0]); st.rnd.delete(p[0]); break;
                // Имя героя: команда ставит строку (в MZ те же параметры); ввод имени игроком — имя уже не знаем
                case 320: if (typeof p[1] === 'string') st.names.set(p[0], p[1]); else st.names.delete(p[0]); break;
                case 303: st.names.delete(p[0]); break;
                case 122: {
                    // Операнд: 0 — число, 1 — переменная, 4 — скрипт; остальное (случайное, данные игры) — не знаем
                    const v = p[3] === 0 ? p[4] : p[3] === 1 ? varOf(p[4]) : p[3] === 4 ? evaluate(tokenize(String(p[4] || '')), st) : UNKNOWN;
                    for (let k = p[0]; k <= p[1]; k++) {
                        const was = varOf(k);
                        st.rnd.delete(k);
                        if (p[2] === 0) { setVar(k, v); continue; }
                        if (typeof was !== 'number' || typeof v !== 'number') { st.vars.delete(k); continue; }
                        setVar(k, [was, was + v, was - v, was * v, v ? Math.trunc(was / v) : was, v ? was % v : was][p[2]]);
                    }
                    // Бросок «случайное от a до b»: одно значение на бросок, чтобы все «Если» по этой переменной сошлись; следующий
                    // раз той же команды — следующее значение (по кругу)
                    if (p[2] === 0 && p[3] === 2 && Number.isFinite(p[4]) && Number.isFinite(p[5]) && p[5] >= p[4]) {
                        // Ветки-варианты и повторы цикла счётчик не двигают и берут последнее выданное значение: k-й бросок
                        // главного пути должен получить k-е значение
                        const main = !st.alt && !quiet;
                        const n = main ? rolls.get(c) || 0 : Math.max((rolls.get(c) || 0) - 1, 0);
                        if (main) rolls.set(c, n + 1);
                        for (let k = p[0]; k <= p[1]; k++) st.rnd.set(k, p[4] + (n % (p[5] - p[4] + 1)));
                    }
                    syncRange('v', p[0], p[1]);
                    gated();
                    break;
                }
                case 355: {
                    let src = String(p[0] || '');
                    while (cmds[i + 1] && cmds[i + 1].code === 655) src += `\n${cmds[++i].parameters?.[0] ?? ''}`;
                    // Очередь пуста: id, оставленный скриптом вне этой команды, чужому скрипту не принадлежит
                    reserved.length = 0;
                    if (c.ext) { const keep = clone(st); sandbox++; script(src); sandbox--; st = keep; } else { script(src); scriptCam(src); codeVoice(src); }
                    // «$gameTemp.reserveCommonEvent(n)»: игра запускает его после текущего скрипта — идём в него, как в 117
                    for (const id of reserved.splice(0)) callCe({ ...c, code: 117, parameters: [id] }, depth, alt);
                    // Скрипт ставит переключатель или переменную — как команды 121 и 122
                    if (!c.ext && (pars || env)) {
                        const w = new Set();
                        for (const m of src.matchAll(/\$game(Switches|Variables)\s*\.\s*setValue\s*\(\s*(\d+)/g)) w.add(`${m[1] === 'Switches' ? 's' : 'v'}${m[2]}`);
                        sync(w);
                        gated();
                    }
                    break;
                }
                case 356: case 357: {
                    plugin(c, cmds, i);
                    // DirectivityShake (MZ): угол следующей тряски. Плагин держит его, пока та тряска не кончится, хоть она и позже в сцене
                    // (сбрасывает в updateShake по её концу, а не по диалогу), — так и здесь: угол ждёт ближайшую 225. Угол 0 — плагин
                    // не вмешивается, тряска как у игры без него
                    if (c.code === 357 && /(?:^|\/)DirectivityShake$/.test(String(p[0] ?? '')) && p[1] === 'SHAKE_SETTING') { const r = Number(p[3]?.rotation) || 0; st.shakeA = r ? r % 360 : undefined; }
                    // Камера плагином (зум, свободная камера, «фокус»): повторить не умеем — место неточное
                    const head = c.code === 356 ? String(p[0] ?? '').slice(0, 200) : `${p[0] ?? ''} ${p[1] ?? ''}`;
                    if (!c.ext && PLUGIN_CAMERA.test(head) && !PLUGIN_NOT_CAMERA.test(head)) vagueCam();
                    break;
                }
                case 261: {
                    // «Показать видео»: на весь экран поверх всего, игра ждёт конца. Плагин со своим command261 (MovieManager)
                    // двигает ролик и не ждёт — такого не пишем
                    const f = ctx && !ctx.movieManager && !sandbox ? movieOne(p[0]) : null;
                    if (!f) break;
                    st.vids.set('m', { f, loop: false, fit: true, top: true, ...(depthNow === 0 ? { own: true } : {}) });
                    vwait('m');
                    st.vids.delete('m');
                    break;
                }
                case 113: return BREAK;
                // «Перейти к метке» — только в ветке варианта, выбранного за игрока (env.force): «Пойти вместе» ставит переменную
                // и прыгает к метке в ветке соседнего варианта (Стеклянный сад, «海岸モブ８»). Идём по блоку метки до его конца, и событие
                // на этом кончается: дальше игра пошла бы по следующей ветке. Главный путь, кадры и альбомы — как раньше (там прыжков не
                // повторяем); метка в блоке самого прыжка (петля «ещё раз») — не прыгаем
                case 119: {
                    if (!forced || st.alt || quiet || jumps >= JUMP_MAX) break;
                    const t = cmds.findIndex((x) => x && x.code === 118 && x.parameters?.[0] === p[0]);
                    if (t < 0) break;
                    const ind = cmds[t].indent || 0;
                    let end = t + 1;
                    while (end < cmds.length && (!cmds[end] || (cmds[end].indent || 0) >= ind)) end++;
                    if (t < i && i < end) break;
                    jumps++;
                    walk(cmds, t + 1, end, depth, alt);
                    return BREAK;
                }
                case 112: {
                    const end = loopEnd(cmds, i);
                    // Песочница параллельной страницы: цикл без выхода (endless) — то, что игра крутит, пока страница идёт; всё до него —
                    // вступление (cycleFrom, метка cyc). Из него игра не выходит: после него песочница не идёт (trapped) — ни дальше по
                    // странице, ни в её следующий проход. Вложенный цикл без выхода ставит свою метку позже внешнего: круг — он
                    const forever = passes > 1 && !st.alt && !quiet && endless(cmds, i, end);
                    if (forever) scenario.push({ k: 'cyc', n: [...st.pics.keys()] });
                    const states = new Set();
                    // Цикл, где события по очереди показывают кадры и ждут (анимация «вручную»), записываем проходами подряд — между
                    // метками rep, одним нажатием их можно пропустить. Первый проход пишется как обычно; следующие — «украшение»,
                    // пока они показывают новое: проход без новой картинки откатываем, остальные — тихо, как раньше
                    const from0 = scenario.length;
                    const marks0 = marks;
                    let again = false;
                    let open = null;
                    let waited = 0;
                    for (let k = 0; k < LOOP_MAX; k++) {
                        const key = JSON.stringify([[...st.vars], [...st.sw], [...st.self], [...st.js]]);
                        if (states.has(key)) break;
                        states.add(key);
                        st.loops++;
                        if (k && again && !open) { extra++; if (!rec(open = { k: 'rep', o: 1 })) { open = null; again = false; } extra--; }
                        const unroll = k > 0 && again;
                        let mark = null;
                        if (k && !unroll) quiet++;
                        if (unroll) { extra++; mark = { len: scenario.length, ext: extRec, decor, side, refused, last: lastPics, lastCam, vids: lastVids, cuts: cuts.length, before: picSig(screen()), spine: spineN, spLast: new Map(lastSpine), marks }; }
                        const r = walk(cmds, i + 1, end, depth, alt);
                        if (k && !unroll) quiet--;
                        if (unroll) {
                            extra--;
                            const mine = scenario.slice(mark.len);
                            if (!passShows(mine, mark.before)) {
                                scenario.length = mark.len;
                                extRec = mark.ext; decor = mark.decor; side = mark.side; refused = mark.refused; lastPics = mark.last; lastCam = mark.lastCam; lastVids = mark.vids; cuts.length = mark.cuts; spineN = mark.spine; lastSpine.clear(); for (const [k, v] of mark.spLast) lastSpine.set(k, v);
                                marks = mark.marks;
                                again = false;
                            } else {
                                waited += mine.reduce((a, x) => a + (x.k === 'wait' ? x.n : 0), 0);
                                if (scenario.length - from0 - (marks - marks0) >= LOOP_SCRIPT || waited >= LOOP_SCRIPT_WAIT) again = false;
                            }
                        } else if (!k) again = scenario.length > from0 && animates(scenario.slice(from0));
                        st.loops--;
                        if (r === BREAK || steps > maxSteps || count() >= MAX_FRAMES) break;
                    }
                    if (open) {
                        extra++;
                        if (scenario[scenario.length - 1] === open) { scenario.pop(); decor--; } else rec({ k: 'rep', o: 0 });
                        extra--;
                    }
                    if (forever) { trapped = true; return BREAK; }
                    i = end;
                    break;
                }
                case 111: case 102: case 301: {
                    if (c.code === 102) snap(0, true);
                    // «Если ролик на картинке n кончился» (MoviePicture isVideoEnd) в цикле меток — игра ждёт его конца
                    if (c.code === 111 && p[0] === 12) { const m = /^\s*\$gameScreen\s*\.\s*picture\s*\(\s*(\d+)\s*\)\s*\.\s*isVideoEnd\s*\(\s*\)\s*;?\s*$/.exec(String(p[1] || '')); if (m) vwait(`p${m[1]}`); }
                    const { branches, end } = blockOf(cmds, i);
                    if (!branches.length) break;
                    let pick = null;
                    const mem = c.code === 111 ? selectors(cmds).get(i) : undefined;
                    if (mem && mem.chain.first === i) { heard.delete(mem.chain); pend.delete(mem.chain); armShows.delete(mem.chain); }
                    if (c.code === 111) {
                        const v = cond(p);
                        // Условие знаем — идём только по нужной ветке
                        if (v !== null) {
                            const b = v ? branches[0] : branches[1];
                            if (b && walk(cmds, b[0], b[1], depth, alt) === BREAK) return BREAK;
                            if (mem && mem.chain.last === i) flush(mem.chain);
                            i = end;
                            break;
                        }
                    }
                    // Песочница: ветка по тому, чего не знаем, с картинками, выбор, бой — кадры страницы зависят от игрока
                    if (strict && (c.code !== 111 || branches.some(([s, e]) => pictorial(cmds, s, e)))) unsure = true;
                    pick = branches.findIndex(([s, e]) => pictorial(cmds, s, e));
                    if (pick < 0) pick = 0;
                    // «Если переключатель включён» над ветками, обе с теми же картинками, а само событие дальше (на том же уровне или выше) выключает этот переключатель:
                    // это флаг «первый вызов» (вызывающий включает его прямо перед вызовом). Когда он неизвестен, вызов — повторный, и
                    // игра идёт по «иначе»: первая ветка здесь — единственный вызов из десятков (подложка врезки 30 % вместо 50 %)
                    // Ветки показывают одни и те же картинки (отличается размер, место): иначе «иначе» — другая сцена, не повтор
                    const lits = (s, e) => JSON.stringify([...new Set(cmds.slice(s, e).flatMap((x) => (x && x.code === 231 ? [String(x.parameters[1])] : x && (x.code === 355 || x.code === 655) ? [...String(x.parameters[0] ?? '').matchAll(/[`'"]([^`'"]+)[`'"]/g)].map((m) => m[1]) : [])))].sort());
                    if (c.code === 111 && p[0] === 0 && p[2] === 0 && branches.length > 1 && branches.every(([s, e]) => pictorial(cmds, s, e))
                        && lits(...branches[0]) !== '[]' && lits(...branches[0]) === lits(...branches[1])
                        && cmds.slice(end).some((x) => x && (x.indent || 0) <= (c.indent || 0) && x.code === 121 && x.parameters[2] === 1 && x.parameters[0] <= p[1] && p[1] <= x.parameters[1])) pick = 1;
                    // Набор наложений (overlayRuns): главный путь — ветка без новой картинки, у одиночного «Если» — никакая (pick -1).
                    // Остальные ветки вариантами не берём: сцена, что зовёт их с разных мест, иначе получает разные кадры там, где они были общими
                    const overlay = c.code === 111 && !mem && overlayRuns(cmds, ctx).has(i);
                    if (overlay) pick = branches.findIndex(([s, e]) => !showsPic(cmds, s, e));
                    // Номер выбора для веток сценария — только на записанном главном пути (не в вариантах и не в тихих повторах
                    // цикла) и у команды самой игры (не из CSV ExternMessage). force — на этом выборе идём по заданной ветке
                    let ck = null;
                    let forcedHere = false;
                    if (c.code === 102 && Array.isArray(p[0]) && where && !st.alt && !quiet && !c.ext) {
                        const place = cmds === list ? where : env.ceOf ? env.ceOf.get(cmds) : null;
                        if (place) {
                            const base = `${place}:${gameIndex(cmds, i)}`;
                            const n = occ.get(base) || 0;
                            occ.set(base, n + 1);
                            ck = n ? `${base}#${n}` : base;
                            const f = env.force ? env.force.get(ck) : undefined;
                            if (Number.isInteger(f) && f >= 0 && f < branches.length) { pick = f; forcedHere = true; }
                        }
                    }
                    // Выбор: плеер покажет варианты и тот, по которому пошла сцена (первый с картинками)
                    if (c.code === 102 && Array.isArray(p[0]) && !rec({ k: 'choice', o: p[0].map(String), i: pick < p[0].length ? pick : -1, ...(ck ? { c: ck } : {}), ...cast(p[0]) })) ck = null;
                    // Варианты — только в самой сцене: общее событие, которое она зовёт (портрет по одежде и стадии), —
                    // одной веткой, как раньше
                    const rest = depth || overlay || altFrames >= ALT_FRAMES ? [] : branches.filter((b, k) => k !== pick && pictorial(cmds, b[0], b[1]));
                    const before = rest.length ? clone(st) : null;
                    // Карта (201) живёт вне st, как и страницы на ней: ветки-варианты начинают с карты развилки и не оставляют свою
                    const mapFork = mapAt;
                    // Ветка «Если» без «иначе», которую игра пропустила бы: что она ставит (имя, бросок), в сцене не остаётся
                    const solo = c.code === 111 && branches.length === 1;
                    const told = solo ? tell(p, mem) : null;
                    const kept = told === false ? [new Map(st.names), new Map(st.rnd)] : null;
                    const at = scenario.length;
                    const blinded = blind;
                    const refusedAt = refused;
                    // Метки главной ветки — прямо в сценарий, мимо rec и его пределов; r — сколько шагов отказано к этому мигу:
                    // вырос внутри ветки — ветка в сценарии с дырой
                    if (ck) { choiceAt.set(ck, { cmds, branches }); putMark({ k: 'opt', c: ck, n: pick, r: refused }); }
                    forks.push(++forkN);
                    if (mem) arms.push({ chain: mem.chain, val: mem.val });
                    // «Если» без «иначе» по неизвестному условию: что он кладёт, игра может и не показать (guess) — к кадрам развилки это не добавляем
                    if (solo && told !== true) guessing++;
                    const camFork = st.cam;
                    // Ветка выбора — свой клип и свой счёт кадров (armNow). Условие знали бы — сюда не дошли; варианты (alt), песочница и
                    // тихие повторы цикла кадров не дают
                    const arm = !!mem && !st.alt && !sandbox && !quiet;
                    const outer = [armNow, armBase, armTalk];
                    const armAt = frames.length;
                    if (arm) { armNow = ++armIds; armBase = frames.length - animFrames; armTalk = false; }
                    if (forcedHere) forced++;
                    const r = pick < 0 ? 0 : walk(cmds, branches[pick][0], branches[pick][1], depth, alt);
                    if (forcedHere) forced--;
                    if (arm) {
                        // Мало кадров — это шаг счётчика, а не своя анимация: кадры остаются общими с тем, что снаружи
                        // Кадры такой ветки идут за тем, что показано перед ней, — как было без веток («лесенка» из по одному кадру на
                        // ветку, где первая ветка — полная петля, не становится своим клипом)
                        const small = frames.length - armAt < ARM_MIN;
                        const before = outer[0] || (armAt ? frames[armAt - 1].arm || 0 : 0);
                        if (small) for (const f of frames.slice(armAt)) { if (before) f.arm = before; else delete f.arm; }
                        // Первый кадр малой ветки мог слиться с предыдущим, но при записи ветка была ещё «чужой»: сливаем теперь
                        if (small && armAt && frames.length > armAt) {
                            const f = frames[armAt];
                            const last = frames[armAt - 1];
                            if (!f.anim && !last.anim && (last.arm || 0) === (f.arm || 0) && !!last.alt === !!f.alt && samePics(last.pics, f.pics) && !(last.msg && !f.msg && f.wait > 0)) {
                                last.wait += f.wait;
                                if (f.msg && !last.wait) last.msg = true;
                                if (!floorCam(last.cam) && floorCam(f.cam)) last.cam = f.cam;
                                frames.splice(armAt, 1);
                            }
                        }
                        armNow = outer[0];
                        armBase = outer[0] || small || armTalk ? outer[1] : frames.length - animFrames;
                        armTalk = outer[2];
                    }
                    if (solo && told !== true) guessing--;
                    if (mem) arms.pop();
                    forks.pop();
                    // Конец цепочки: игра выполнила бы одну ветку, мы прошли все подряд, и в номере осталась последняя.
                    // Она и будет главной (хеши кадров прежние), остальные — варианты через alts
                    if (mem && mem.chain.last === i && armShows.has(mem.chain)) {
                        for (const [n, list] of armShows.get(mem.chain)) {
                            const last = list[list.length - 1].name;
                            const names = [...new Set(list.map((x) => x.name))].filter((x) => x !== last);
                            const q = st.pics.get(n);
                            // Варианты нужны, только когда цепочка меняет саму основу — плотную картинку на весь экран (цвет волос у героини на готовом
                            // CG). Одежда, голова, волосы, фигура в рост — слой над чужой основой, не сцена: ×N кадров на каждую позу
                            if (!names.length || names.length >= CHAIN_ALTS || !q || q.alts || q.name !== last || (ctx && ctx.kind && (ctx.kind(last) !== 'cg' || (ctx.partial && ctx.partial(last))))) continue;
                            q.alts = [...names, last];
                            q.chainAlts = mem.chain;
                            delete q.altsDone;
                        }
                        armShows.delete(mem.chain);
                    }
                    // Ветка упёрлась в предел команд или кадров — метки конца нет: обрезанную ветку плеер не показывает
                    if (ck && !halt && steps <= maxSteps && count() < MAX_FRAMES) putMark({ k: 'join', c: ck, r: refused });
                    if (kept) { [st.names, st.rnd] = kept; }
                    if (r !== BREAK) {
                        settle(p, mem, solo, told, at, blinded, refusedAt);
                        if (mem && mem.chain.last === i) flush(mem.chain);
                    }
                    if (rest.length) {
                        // Конец своей ветки — кадром (дальше за ним — варианты из других веток), потом каждая другая ветка —
                        // от того, что было до развилки
                        const forkAt = frames.length;
                        snap(0, false, true);
                        const forked = frames[frames.length - 1];
                        const mine = clone(st);
                        const mapMine = mapAt;
                        for (const [s, e] of rest) {
                            st = { ...clone(before), echo: null, alt: true };
                            mapAt = mapFork;
                            const was = JSON.stringify(current());
                            forks.push(++forkN);
                            walk(cmds, s, e, depth, true);
                            forks.pop();
                            if (JSON.stringify(current()) !== was) snap(0, false, true);
                        }
                        st = mine;
                        mapAt = mapMine;
                        // Только развилка самой сцены: внутри варианта (st.alt) свои кадры ждут конца внешней
                        const hung = st.alt ? [] : frames.slice(forkAt).filter((f) => forkSnaps.has(f));
                        // Ждущих кадров — не больше ALT_FRAMES, как и кадров из других веток: развилки подряд без реплики между ними не копят тысячи
                        if (hung.length > 1 && oneVaried(hung) && pendFork.reduce((a, x) => a + x.frames.length, 0) + hung.length <= ALT_FRAMES) pendFork.push({ frames: hung, ids: new Set(current().map((v) => v.n)) });
                        // Этот кадр уже снят — следующая реплика его не повторяет
                        st.echo = JSON.stringify(current());
                        st.echoFrame = forked && !forked.alt && JSON.stringify(forked.pics) === st.echo ? forked : null;
                    }
                    if (r === BREAK) return BREAK;
                    doubtCam(cmds, branches, pick, camFork);
                    i = end;
                    break;
                }
                case 117: callCe(c, depth, alt); break;
                default: break;
            }
        }
        return 0;
    };
    // Параллельная страница повторяется, пока держится её условие: проходы — пока состояние не повторилось (петля) или
    // она не выключила себя сама («один раз»). Обычная сцена — один проход
    // Музыка карты (env.lead) — та, что играет, когда сцена начинается: её запоминает «Запомнить BGM» (243)
    if (env && env.lead && env.lead.bgm && env.lead.bgm.name && ctx && ctx.audio) {
        const hit = ctx.audio('bgm', String(env.lead.bgm.name));
        if (hit) st.bgmNow = { k: 'snd', kind: 'bgm', f: hit.rel, vol: num(env.lead.bgm.volume, 90), pitch: num(env.lead.bgm.pitch, 100), pan: num(env.lead.bgm.pan, 0) };
    }
    const passes = (env && env.passes) || 1;
    const seenPass = new Set();
    let repeat = false;
    for (let k = 0; k < passes && !halt && !trapped; k++) {
        if (passes > 1) {
            const key = JSON.stringify([[...st.vars], [...st.sw], [...st.self], [...st.js]]);
            if (seenPass.has(key)) { repeat = true; break; }
            seenPass.add(key);
        }
        walk(list || [], 0, (list || []).length, 0, false);
        if (steps > maxSteps || count() >= MAX_FRAMES) break;
    }
    ending = true;
    snap();
    // Всё вырезали, а картинки остались: сцена без реплик и звука не получит «Смотреть сцену» — возвращаем вырезанное
    // по порядку, пока не вернётся реплика или звук
    if (cuts.length && scenario.some((x) => x.k === 'pics') && !scenario.some((x) => x.k === 'say' || x.k === 'snd')) {
        for (const batch of cuts) {
            for (const [at, x] of [...batch].reverse()) { scenario.splice(Math.min(at, scenario.length), 0, x); if (inExt.has(x)) extRec++; else if (inDecor.has(x)) decor++; else if (inSide.has(x)) side++; else if (inMark.has(x)) marks++; }
            if (scenario.some((x) => x.k === 'say' || x.k === 'snd')) break;
        }
    }
    // Музыка и фон карты (env.lead: autoplayBgm/Bgs, gallery.readSources): игра включает их сама, без команды в событии, и сцена с
    // ними звучит с первой реплики. В начало — если до первой реплики событие само этот канал не ставит и не останавливает. Сцена без
    // реплик (одни картинки) — как была
    const lead = env && env.lead;
    const first = lead ? scenario.findIndex((x) => x.k === 'say' || x.k === 'choice') : -1;
    if (first >= 0 && ctx && ctx.audio) {
        const head = scenario.slice(0, first);
        const add = [];
        for (const kind of ['bgm', 'bgs']) {
            const a = lead[kind];
            if (!a || !a.name || head.some((x) => (x.k === 'snd' || x.k === 'stop') && x.kind === kind)) continue;
            const hit = ctx.audio(kind, String(a.name));
            if (hit) add.push({ k: 'snd', kind, f: hit.rel, vol: num(a.volume, 90), pitch: num(a.pitch, 100), pan: num(a.pan, 0) });
        }
        scenario.unshift(...add);
    }
    const shots = [...parOf.values()].some((x) => x.o.length);
    // Шаги, что отменила вернувшаяся ветка (back), — вон; наборы, что событие создало само, нужны отбору сцен (analyze)
    return { frames, mentions: mentions.size > MENTIONS_MAX ? [] : [...mentions], lit, movies, wildMovies, scenario: scenario.some((x) => x.drop) ? scenario.filter((x) => !x.drop) : scenario, ...(ownSpine.size ? { ownSpine } : {}), ...(blank ? { blank: true } : {}),
        ...(parClips.length ? { parClips } : {}), ...(shots ? { parOf } : {}), ...(choiceAt.size ? { choiceAt } : {}),
        ...(codeMirror ? { codeMirror } : {}), ...(unsure ? { unsure } : {}), ...(halt ? { off: true } : {}), ...(passes > 1 && !halt && !repeat ? { cut: true } : {}),
        // Прогон ветки выбора (env.force): сколько шагов отказано и упёрся ли он в предел — ветке «до конца сцены» обрезанной не быть
        ...(env && env.force ? { refused, full: steps > maxSteps || count() >= MAX_FRAMES } : {}) };
}

// Номера, от которых зависит включение страниц игры: переключатели общих событий и условия страниц карт («s12», «v5», «self»)
const PAR_IDS = new WeakMap();
function parIds(pars) {
    if (!PAR_IDS.has(pars)) PAR_IDS.set(pars, new Set([...pars.ce.map((c) => `s${c.sw}`), ...[...pars.maps.values()].flatMap((evs) => evs.flatMap((e) => e.ids))]));
    return PAR_IDS.get(pars);
}

// Самая старшая страница события, чьи условия выполнены (так игра выбирает страницу), или -1. Чего не знаем — «нет».
// Своё событие сцены (own) — и по её переключателям «A–D»
function activePage(pages, S, own) {
    for (let i = pages.length - 1; i >= 0; i--) {
        const c = pages[i].c;
        if (!c) return i;
        if (c.switch1Valid && S.sw.get(c.switch1Id) !== true) continue;
        if (c.switch2Valid && S.sw.get(c.switch2Id) !== true) continue;
        if (c.variableValid) { const v = S.vars.get(c.variableId); if (!(typeof v === 'number' && v >= c.variableValue)) continue; }
        if (c.selfSwitchValid && !(own && S.self.get(c.selfSwitchCh) === true)) continue;
        if (c.itemValid || c.actorValid) continue;
        return i;
    }
    return -1;
}

// Что читает параллельная страница (и общие события, которые она зовёт): переключатели и переменные в условиях,
// операндах, именах «\\V[n]» и скриптах. Её проход пересчитываем, только когда сцена меняет их (стадия, номер кадра).
// Команды разворота ExternMessage (ext) — не её: их читает только сцена
const WATCHED = new WeakMap();
function watched(list, ces, depth = 0, seen = new Set()) {
    if (WATCHED.has(list) && !depth) return WATCHED.get(list);
    const vars = new Set();
    const sw = new Set();
    let self = false;
    for (const c of list || []) {
        if (!c || c.ext) continue;
        const p = c.parameters || [];
        if (c.code === 111 && p[0] === 0) sw.add(p[1]);
        if (c.code === 111 && p[0] === 1) { vars.add(p[1]); if (p[2] === 1) vars.add(p[3]); }
        if (c.code === 111 && p[0] === 2) self = true;
        if (c.code === 122 && p[3] === 1) vars.add(p[4]);
        if ((c.code === 231 || c.code === 232) && p[3] === 1) { vars.add(p[4]); vars.add(p[5]); }
        if (c.code === 117 && ces && ces[p[0]] && depth < MAX_DEPTH && !seen.has(p[0])) {
            seen.add(p[0]);
            const w = watched(ces[p[0]].list, ces, depth + 1, seen);
            for (const n of w.vars) vars.add(n);
            for (const n of w.sw) sw.add(n);
            self = self || w.self;
        }
        const text = JSON.stringify(p);
        for (const m of text.matchAll(/\\\\v\[(\d+)\]/gi)) vars.add(Number(m[1]));
        for (const m of text.matchAll(/\$gameVariables\s*\.\s*value\s*\(\s*(\d+)/g)) vars.add(Number(m[1]));
        for (const m of text.matchAll(/\$gameSwitches\s*\.\s*value\s*\(\s*(\d+)/g)) sw.add(Number(m[1]));
    }
    const out = { vars: [...vars].sort((a, b) => a - b), sw: [...sw].sort((a, b) => a - b), self };
    if (!depth) WATCHED.set(list, out);
    return out;
}

// Кадры прохода страницы из её сценария (песочница): экран — только картинки сцены, и сколько он стоит: паузы, ожидание
// движения и эффектов («ждать завершения»), как в игре. Смена без паузы — видна только последняя. Звуки (эффекты,
// голоса) — по времени от первого кадра. Петля: пауза до первого кадра — хвост последнего (круг), а номера, которые
// проход рисует не с начала, в начале круга стоят такими, какими их оставил прошлый проход. Только анимация: два кадра и
// больше, хоть под одним номером меняется сама картинка или один кадр сменяет другой под соседними номерами (показать
// следующий, стереть прошлый), а не тряска и не мигание; каждый кадр — не дольше PAR_WAIT.
// Метка cyc — начало вечного цикла страницы (runList в песочнице): что до неё — вступление (проявление первого кадра,
// предзагрузка), игра проходит его один раз, и в круг оно не входит. Меток две и больше (вложенный цикл без выхода) — круг
// с последней: игра крутит внутренний. n у метки — номера картинок на экране перед циклом:
// номер, который был и пропал к первому кадру, цикл стирает сам — прошлый проход его в начало круга не переносит
const NO_CYCLE = { frames: [], at: [], sig: [], len: 0, s: [] };
function cycleFrom(steps, keep, once) {
    const frames = [];
    const sounds = [];
    const vis = (pics) => pics.filter((v) => Number(v.op ?? 255) > 0);
    const sigOf = (pics) => JSON.stringify(vis(pics).map((v) => [v.n, v.name, v.x, v.y, v.zx, v.zy, v.cell ? v.cell.i : -1]));
    let lead = 0;
    let t = 0;
    let before = null;
    for (const x of steps) {
        if (x.k === 'cyc') { frames.length = 0; sounds.length = 0; lead = 0; t = 0; before = new Set(x.n); continue; }
        if (x.k === 'pics') {
            const pics = x.pics.filter(keep);
            const last = frames[frames.length - 1];
            if (!pics.length && !last) continue;
            if (last && (!last.d || sigOf(last.pics) === sigOf(pics))) { last.pics = pics; continue; }
            frames.push({ pics, d: 0 });
        } else if (x.k === 'wait') {
            if (frames.length) frames[frames.length - 1].d += x.n; else lead += x.n;
            t += x.n;
        } else if (x.k === 'snd' && (x.kind === 'se' || x.kind === 'voice')) sounds.push([t, { f: x.f, vol: x.vol, pitch: x.pitch, pan: x.pan }]);
        // Анимация плагина, реплика, выбор внутри страницы — не петля картинок
        else if (x.k === 'anim' || x.k === 'say' || x.k === 'choice') return null;
        if (frames.length > ANIM_CELLS) return null;
    }
    // Одинаковые подряд (после склейки смен без паузы) — один кадр
    const merged = [];
    for (const f of frames) {
        const last = merged[merged.length - 1];
        if (last && sigOf(last.pics) === sigOf(f.pics)) last.d += f.d; else merged.push({ pics: f.pics, d: f.d });
    }
    if (merged.length < 2) return null;
    if (!once) {
        merged[merged.length - 1].d += lead;
        const end = merged[merged.length - 1].pics;
        for (const v of end) {
            if (before && before.has(v.n)) continue;
            for (const f of merged) {
                if (f.pics.some((u) => u.n === v.n)) break;
                f.pics = [...f.pics, v].sort((a, b) => a.n - b.n);
            }
        }
    }
    const last = merged[merged.length - 1];
    if (!last.d) last.d = 1;
    const by = new Map();
    for (const f of merged) for (const v of vis(f.pics)) { if (!by.has(v.n)) by.set(v.n, new Set()); by.get(v.n).add(v.cell ? `${v.name}#${v.cell.i}` : v.name); }
    // Смена кадра по соседним номерам: два кадра, где у каждого есть картинка, которой нет у другого (мигание и проявление
    // поверх той же основы — только добавляют и убирают одну)
    const shown = merged.map((f) => new Set(vis(f.pics).map((v) => (v.cell ? `${v.name}#${v.cell.i}` : v.name))));
    const swaps = shown.some((a, i) => shown.some((b, j) => j > i && [...a].some((x) => !b.has(x)) && [...b].some((x) => !a.has(x))));
    if (![...by.values()].some((x) => x.size >= 2) && !swaps) return null;
    if (merged.some((f, k) => !(once && k === merged.length - 1) && !(f.d >= 1 && f.d <= PAR_WAIT))) return null;
    const at = [];
    let len = 0;
    for (const f of merged) { at.push(len); len += f.d; }
    const s = [];
    for (const [tt, se] of sounds) {
        let tc = tt - lead;
        if (tc < 0) tc = once ? 0 : tc + len;
        if (tc < len) s.push([tc, se]);
    }
    return { frames: merged, at, sig: merged.map((f) => sigOf(f.pics)), len, s, ...(once ? { once: true } : {}) };
}

// Что видно на экране шага: картинки не прозрачные и не «интерфейс» — имя, место, масштаб, кадр листа
const picSig = (pics) => JSON.stringify(pics.filter((p) => Number(p.op ?? 255) > 0 && !NOT_CG.test(p.name)).map((p) => [p.name, p.x, p.y, p.zx, p.zy, p.cell ? p.cell.i : -1]));
// Проход цикла — анимация, если в нём есть пауза, нет реплик и готовых анимаций, а видимый экран бывает двух видов и больше
const animates = (steps) => steps.some((x) => x.k === 'wait') && !steps.some((x) => x.k === 'say' || x.k === 'choice' || x.k === 'anim')
    && new Set(steps.filter((x) => x.k === 'pics').map((x) => picSig(x.pics))).size >= 2;
// Проход показал новое: картинку, не такую, как экран до него (before — его подпись), или анимацию
const passShows = (steps, before) => steps.some((x) => x.k === 'anim' || (x.k === 'pics' && picSig(x.pics) !== before));

// Файлы под имя с неизвестными частями (WILD), по порядку номеров. Шаблоны повторяются во многих событиях — помним их
// в ctx. Из известных частей должно остаться хоть min букв и цифр, иначе подходит всё
const NATURAL = new Intl.Collator('en', { numeric: true }).compare;
function matching(ctx, kind, pattern, list, min) {
    ctx.cache = ctx.cache || new Map();
    const key = `${kind}\n${pattern}`;
    if (!ctx.cache.has(key)) {
        // Дыры подряд («a» + x + y) — одна: иначе перебор шаблона растёт со степенью их числа
        const parts = pattern.replace(new RegExp(`${WILD}+`, 'g'), WILD).split(WILD);
        const re = parts.join('').replace(/[\s/_\-.]/g, '').length >= min ? new RegExp(`^${parts.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*?')}$`) : null;
        ctx.cache.set(key, re ? list.filter((n) => re.test(n)).sort(NATURAL) : []);
    }
    return ctx.cache.get(key);
}

// Реплика плагина DialogFromCSVwithPic: «showDialogById» берёт строки из data/<csvFile>. Плагин в подпапке js/plugins
// — «папка/имя». Ответ — аргументы команды или null. Один признак и для чтения файлов (gallery.js), и для реплик
function csvDialog(c) {
    const p = c && c.code === 357 ? c.parameters || [] : [];
    const a = p[3] && typeof p[3] === 'object' ? p[3] : null;
    // id плагин ищет строкой как есть: число в аргументе не найдёт и он
    return a && /(?:^|\/)DialogFromCSV/i.test(String(p[0])) && p[1] === 'showDialogById' && typeof a.dialogId === 'string' && a.dialogId ? a : null;
}

// Таблица реплик из CSV — так же, как читает плагин: блоки по 4 строки, «,» без кавычек, пробелы по краям срезаны;
// в первой строке блока id и имя, текст — третий столбец каждой из четырёх. Кавычки не разбираем, как и он: текст
// в плеере тот же, что в игре. Повтор id — побеждает последний
function dialogCsv(text) {
    const rows = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/);
    const out = new Map();
    for (let i = 0; i < rows.length; i += 4) {
        if (!rows[i].trim()) continue;
        const cols = rows[i].split(',').map((s) => s.trim());
        if (!cols[0]) continue;
        const lines = [cols[2] || ''];
        for (let k = 1; k < 4; k++) lines.push(i + k < rows.length ? (rows[i + k].split(',').map((s) => s.trim())[2] || '') : '');
        out.set(cols[0], { name: cols[1] || '', lines });
    }
    return out;
}

// Окно выбора LL_GalgeChoiceWindow «showChoice»: вопрос (messageText) и варианты (choices — JSON со строками-JSON).
// Ответ — { text, choices: [{ label, switchId }] } или null
function galgeChoice(c) {
    const p = c && c.code === 357 ? c.parameters || [] : [];
    const a = p[3] && typeof p[3] === 'object' ? p[3] : null;
    if (!a || !/(?:^|\/)LL_GalgeChoiceWindow$/i.test(String(p[0])) || p[1] !== 'showChoice') return null;
    let list;
    try { list = JSON.parse(a.choices || 'null'); } catch { return null; }
    if (!Array.isArray(list)) return null;
    const choices = [];
    for (const s of list) {
        let x;
        try { x = typeof s === 'string' ? JSON.parse(s) : s; } catch { return null; }
        if (x && typeof x === 'object') choices.push(x);
    }
    return { text: typeof a.messageText === 'string' ? a.messageText : '', choices };
}

function safeObj(s) {
    try { const v = typeof s === 'string' ? JSON.parse(s) : s; return v && typeof v === 'object' && !Array.isArray(v) ? v : null; } catch { return null; }
}

function safeJson(s) {
    try { const v = JSON.parse(s); return Array.isArray(v) ? v : null; } catch { return null; }
}

// Готовые картинки кадров: основа — нижняя плотная картинка во весь экран (CG), всё под ней не видно —
// выкидываем; сверху — слои, лица, эффекты; интерфейс (окна, кнопки, «status»), портреты, фоны и картинки, которые
// показывают многие события (общие детали интерфейса), — не часть CG. info(name) → { kind, uses } или null.
// Кадр из листа (cell) — всегда склейкой: целым файлом был бы весь лист. Ответ — готовые картинки по порядку, без
// повторов: { layers } — основа со слоями (склеит ffmpeg), { name } — целая картинка, поверх которой ничего нет
// panel — сцена без CG (бои Wren and Lumi): кадр — стопка деталей на одном месте экрана, см. panelStack
// script — кадр для плеера сцены, не для альбома: одиночная бледная картинка (затемнение, переход, воспоминание: op до
// FAINT_MAX) не должна светиться во всю яркость — её описание берёт и то, что под ней по правилам альбома (faint). Альбом
// получает ту же целую картинку, что и раньше
const FAINT_MAX = 240;
// Рисунок с полом виден на экране не меньше этой доли своей непрозрачной рамки: событие ставит картинку со сдвигом и масштабом,
// экран её режет (кадр с комнатой показывал бы кусок, а целый файл — весь рисунок), и тогда кадр — прежний целый файл без пола
const SHOWN_MIN = 0.97;
// Врезка по имени («Cut-in_hip2», «BustCutin»): вставка с деталью поверх сцены, комнаты под ней нет
const CUTIN_NAME = /cut[-_ ]?in/i;
// Стоячая поза или бюст по имени файла («queen_st02», «queen_bu01», «kizoku01_st002», «heroine_bust»): портрет героя, не кадр сцены
// поверх карты — комнаты под ним нет. Слово целиком (после «_», «-», пробела), с номером или без
const PORTRAIT_NAME = /(?:^|[_\-/ ])(?:st|bu|bust)\d*(?=[_\-/ ]|$)/i;
// Кадры одной камеры в одном событии: пол либо у всех, либо ни у одного — иначе фон прыгает между комнатой и чёрным.
// Первый прогон собирает камеры, где пол кому-то отказали (rejected) и где он есть (floored); для таких камер второй прогон
// (info.banned — кадры по ссылке на снимок камеры, см. analyze) пола не кладёт вовсе
function composeFrames(frames, info, panel = false, script = false) {
    return composeOnce(frames, info, panel, script, null);
}
// Камеры события, под которыми пол даём не всем кадрам (кому-то отказали, а кому-то положили): их ключи
function floorBans(frames, info) {
    const probe = { rejected: new Set(), floored: new Set() };
    composeOnce(frames, info, false, false, probe);
    return [...probe.rejected].filter((k) => probe.floored.has(k));
}
function composeOnce(frames, info, panel, script, probe) {
    const out = [];
    const seen = new Map();
    for (const frame of frames) {
        // Невидимые (прозрачность 0: игра готовит плавную смену кадров) — не в склейку
        let f = { ...frame, pics: frame.pics.filter((p) => Number(p.op ?? 255) > 0) };
        const shown = f.pics;
        // Вспышка или затемнение (одноцветная «white», «black», «fade» на весь экран): непрозрачная — экран залит,
        // кадра сцены нет (The Lantern Road: белые обложки сцен); полупрозрачная — оттенок, не деталь
        // Чёрная подложка под CG — не вспышка: кадр пропускаем, только если над залившей экран картинкой ничего нет
        const flat = (p) => info(p.name)?.flat;
        const fills = (p) => flat(p) && Number(p.op ?? 255) >= 255 && !(Number(p.x) || 0) && !(Number(p.y) || 0) && Math.abs(Number(p.zx ?? 100)) >= 100 && Math.abs(Number(p.zy ?? 100)) >= 100;
        const topFill = f.pics.findLastIndex(fills);
        if (topFill >= 0 && f.pics.slice(topFill + 1).every(flat)) continue;
        f = { ...f, pics: f.pics.filter((p) => !flat(p)) };
        if (panel) {
            const stack = panelStack(f.pics, info);
            if (!stack) continue;
            const slim = (st, from = 0) => st.slice(from).map(({ name, x, y, o, zx, zy, op, cell }) => ({ name, x, y, o, zx, zy, op, ...(cell ? { cell } : {}) }));
            const layers = slim(stack);
            const key = JSON.stringify(layers);
            // Прежний вид кадра — каким он был до основы под деталью (panelStack) и до добавки после развилки (mergeForks, f.was):
            // распознавание оценивает кадр по хэшу его слоёв, у нового вида оценки нет, и панель пропала бы до пересчёта (часы).
            // Сборка берёт оценку прежнего вида, пока своей нет. Ближний вид — первым
            const olds = [];
            if (stack.under) olds.push(slim(stack, stack.under));
            if (f.was) {
                const w = panelStack(f.was.filter((p) => Number(p.op ?? 255) > 0 && !flat(p)), info);
                if (w) { olds.push(slim(w)); if (w.under) olds.push(slim(w, w.under)); }
            }
            const was = olds.filter((o, k) => o.length >= 2 && JSON.stringify(o) !== key && olds.findIndex((q) => JSON.stringify(q) === JSON.stringify(o)) === k);
            const had = seen.get(key);
            const borrowedPanel = stack.every((p) => p.par);
            if (had) {
                if (!f.alt) delete had.alt;
                if (!borrowedPanel) delete had.par;
                for (const o of was) if (!(had.was || []).some((q) => JSON.stringify(q) === JSON.stringify(o))) (had.was ||= []).push(o);
                continue;
            }
            const item = { layers, panel: true, ...(was.length ? { was } : {}), ...(f.alt ? { alt: true } : {}), ...(borrowedPanel ? { par: true } : {}) };
            seen.set(key, item);
            out.push(item);
            continue;
        }
        // Основа — нижняя плотная картинка во весь экран: слои-различия бывают плотными (тело, одежда) и тоже «CG»,
        // а если брать верхнюю — потеряли бы всё под ней. Лучше та, что закрывает весь экран (фон под CG без
        // фона); такой нет — нижняя CG с прозрачными местами; нет и её — нижний кадр листа анимации
        // Врезка в рамке (framed) — основа, только если в кадре нет других картинок сцены (CG, слоёв, портретов): тогда она и есть
        // кадр. Рядом с ними она остаётся слоем, как была: миниигра с книгой кладёт врезки поверх сцены, и от основы-врезки
        // кадр сцены съёжился бы до неё
        const crowd = f.pics.some((p) => { const k = info(p.name); return k && !k.framed && ['cg', 'layer', 'portrait'].includes(k.kind) && !notCg(p.name); });
        const cg = (p) => { const k = info(p.name); return k && k.kind === 'cg' && !notCg(p.name) && !(k.framed && crowd) ? k : null; };
        // Сплошная CG, которая лежит ровно на экране (без сдвига, масштаба и прозрачности), закрывает всё под собой: основа —
        // верхняя такая (под ней ничего не видно — склеивать нечего; анимация из сменяющих друг друга кадров — сами файлы)
        // Масштаб — с поправкой на размер файла: CG больше экрана в 50 % закрывает экран, как в 100 %
        const full = (p) => { const k = info(p.name); return Math.abs(Number(p.zx ?? 100)) * (k?.fx ?? 1) >= 100 && Math.abs(Number(p.zy ?? 100)) * (k?.fy ?? 1) >= 100; };
        const covers = (p) => cg(p) && !cg(p).partial && !p.cell && !p.o && (Number(p.x) || 0) <= 0 && (Number(p.y) || 0) <= 0
            && full(p) && Number(p.op ?? 255) >= 255;
        let base = -1;
        for (let i = f.pics.length - 1; i >= 0 && base < 0; i--) if (covers(f.pics[i])) base = i;
        // Экрана CG не закрывает (персонаж на прозрачном холсте): под ней «пол» — плотный фон во весь экран, и всё между
        // ним и CG (второй персонаж, детали) игрок тоже видел. Основа — верхний такой пол под нижней CG, иначе склейка —
        // одна фигура на чёрном (Thistle Tower: «1-0z bg», мужчина-слой, Кохана). Имя фона («… bg», «背景») полом быть не
        // мешает, но интерфейс с фоном в имени («menu_bg», «Status_bg», «window…») — не пол: NOT_CG судит имя без слов фона.
        // CG из многих событий (больше CG_REUSE·2: «002Magical_Stand_rage» у oaken quay — в 16) — спрайт разговора, не сцена: пол под
        // неё не кладём, иначе каждый разговор в новой комнате стал бы своей склейкой и своей «сценой»
        const top = f.pics.findIndex(cg);
        if (base < 0 && top > 0 && (cg(f.pics[top]).uses || 0) <= CG_REUSE * 2) {
            // Фон-слой: однотонный фон («4-1z bg» у Thistle Tower, 4 КБ) по байтам — «слой», но экран закрывает; без него под
            // телами оставался светлый ореол, а тень над ним («kage») становилась основой кадра
            // Слово папки («UI sozai/backimage-red», 素材 — «материалы» игры) у фона, который показывают считанные сцены, не мешает:
            // судит само имя файла. Интерфейс по папке («window/…») показывают многие события — ему пола не видать, как и «menu_bg»
            const floorName = (p, k) => { const n = p.name.replace(BG_WORD, '$1_'); return !NOT_CG.test(n.slice(n.lastIndexOf('/') + 1)) && (!NOT_CG.test(n) || (k.uses || 0) <= CG_REUSE * 2); };
            const floor = (p) => { const k = info(p.name); return k && (['cg', 'backdrop'].includes(k.kind) || (k.kind === 'layer' && BG_NAME.test(p.name))) && !k.partial && !p.cell && !p.o && (Number(p.x) || 0) <= 0 && (Number(p.y) || 0) <= 0
                && full(p) && Number(p.op ?? 255) >= 255 && floorName(p, k); };
            for (let i = top - 1; i >= 0 && base < 0; i--) if (floor(f.pics[i])) base = i;
        }
        const noFull = base < 0;
        if (base < 0) base = f.pics.findIndex((p) => cg(p) && !cg(p).partial);
        if (base < 0) base = f.pics.findIndex(cg);
        // Стопку собрал код игры (info.code, имена из ctx.codeNames: loadCG кладёт голову, лицо и тело слоями, а «ноги» из неё — единственная CG):
        // основа — нижний слой стопки, иначе слои под первой CG отрезало бы и сцена вышла бы без лица. У остальных игр набора нет
        if (noFull && base > 0 && info(f.pics[base].name)?.code) {
            const low = f.pics.findIndex((p) => info(p.name)?.code && !p.cell && ['cg', 'layer'].includes(info(p.name)?.kind) && !notCg(p.name));
            if (low >= 0 && low < base) base = low;
        }
        let fromUnder = false;
        let seeAt = base;            // прозрачная CG, под которую легли слои ниже (fromUnder): по ней судим, фигура ли это
        // Основа с прозрачными местами и пола под ней нет: то, что игра положила под неё номером ниже (пар «06-C1-000yuge» под
        // фигурой), тоже часть кадра. Берём подряд идущие картинки во весь экран — слой или CG; первая другая (портрет,
        // фон, мелочь, картинка из многих событий) — стоп, иначе в кадр попал бы спрайт разговора
        if (base > 0 && cg(f.pics[base])?.partial && !f.pics[base].cell) {
            // Фон с прозрачными местами («2-13z bg» у Thistle Tower: комната с вырезом под тело) — тоже под ней: слово фона в имени
            // не мешает (как у пола выше), остальное судит notCg. Спрайту разговора (CG из многих событий) комнату не тянем — как пол
            const bgWord = (cg(f.pics[base])?.uses || 0) <= CG_REUSE * 2;
            const under = (p) => { const k = info(p.name); return k && ['layer', 'cg'].includes(k.kind) && !p.cell && !p.o && !notCg(bgWord ? p.name.replace(BG_WORD, '$1_') : p.name) && (Number(p.x) || 0) <= 0 && (Number(p.y) || 0) <= 0
                && full(p) && (k.uses || 0) <= CG_REUSE * 2; };
            const was = base;
            while (base > 0 && under(f.pics[base - 1])) base--;
            fromUnder = base < was;
            seeAt = was;
        }
        if (base < 0) base = f.pics.findIndex((p) => (p.cell || p.seq) && info(p.name) && !NOT_CG.test(p.name));
        if (base < 0) continue;
        // Стоячая фигура, оставшаяся на экране от другой картинки (игра ставит её слоями «stand-…-body», «-hair», «-ah»), в склейку
        // не идёт целиком: тело и лицо отсеет проверка ниже как портрет, а прозрачные волосы и пятна от неё остались бы
        // торчать из угла кадра. Папка слоя — имя без последнего слова; слои семьи, в которой есть портрет (и это не семья
        // основы), — тоже часть портрета
        const family = (name) => { const m = /^(.+)[-_/][^-_/]+$/.exec(name); return m ? m[1] : null; };
        const baseFamily = family(f.pics[base].name);
        const portraitOf = new Set(f.pics.slice(base + 1).filter((p) => info(p.name)?.kind === 'portrait' && !p.cell).map((p) => family(p.name)).filter((x) => x && x !== baseFamily));
        const b0 = f.pics[base];
        const stack = f.pics.slice(base).filter((p, i) => {
            if (i === 0) return true;
            const k = info(p.name);
            if (!k || notCgPart(p.name, k.kind)) return false;
            if (portraitOf.has(family(p.name)) && !p.cell && !p.seq) return false;
            if (p.cell || p.seq) return true;
            if (!['cg', 'layer', 'other', 'animation'].includes(k.kind)) return false;
            return !(k.kind === 'other' && k.uses > CG_REUSE * 2);
        });
        // alt — картинка только из других веток (вариант): в альбом сцены она идёт после того, как картинки главных веток
        // всех событий уже разобраны
        // par — на кадре видно только параллельную страницу: у неё свой альбом
        const borrowed = stack.every((p) => p.par);
        const add = (key, item) => {
            const had = seen.get(key);
            if (had) { if (!f.alt) delete had.alt; if (!borrowed) delete had.par; return; }
            if (f.alt) item.alt = true;
            if (borrowed) item.par = true;
            seen.set(key, item);
            out.push(item);
        };
        // Пол из карты: игра рисует прозрачную фигуру (CG с прозрачными местами или слой под ней) прямо поверх карты —
        // под ней комната, а не чёрное. Только если основа лежит на экране целиком (как пол-картинка выше), её показывают немногие
        // события (спрайт разговора в каждой комнате стал бы своим кадром), а на экране нет ничего, что его закрывает: ни пола-
        // картинки и заливки под ней (чёрная подложка), ни шторки поверх («fadeBG», «mask» — комната под ней не видна, а кадр
        // с ней — чёрный экран и с полом). Камера кадра — floorCam; что рисовать, решает сборка (info.floorOf: карта
        // читается, тайлов на экране хватает). Пол — не слой: слои кадра прежние, пол лежит рядом (floor).
        // И только под фигурой (info.figure — замер сборки, «ok»): экран поверх карты (окно навыков, телефон, мини-игра, плакат,
        // пелена обучения), почти сплошная картинка, врезка в рамке и портрет сбоку — без комнаты, как раньше. Замера нет — без
        // пола, а имя — в info.figAsk: сборка замерит и пройдёт ещё раз
        let floor = null;
        // dim — комната, которую кадр получил бы, если бы экран не был погашен (221): кадр снят в темноте, пола ему нет, но сцена из
        // одной комнаты (levelFloors) может его положить рядом с соседями, чтобы фон не прыгал между комнатой и чёрным
        let dim = null;
        {
            const lit = f.cam && f.cam.dark ? { ...f.cam, dark: false } : f.cam;
            const k0 = info(b0.name);
            const seeThrough = fromUnder || (k0 && k0.kind === 'cg' && k0.partial);
            const solid = (p) => { const k = info(p.name); return k && !k.partial && !p.cell && !p.o && (Number(p.x) || 0) <= 0 && (Number(p.y) || 0) <= 0 && full(p) && Number(p.op ?? 255) >= 255; };
            if (info.floorOf && f.cam && floorCam(lit) && !(info.banned && info.banned.has(f.cam)) && k0 && seeThrough && !b0.cell && !b0.seq && !b0.o && (Number(b0.x) || 0) <= 0 && (Number(b0.y) || 0) <= 0 && full(b0)
                && !shown.some((p) => p !== b0 && solid(p))) {
                // Спрайт из многих событий (больше CG_REUSE·2) комнаты не получает, но камеру делит с кадрами сцены: пол у них — как у него
                if ((k0.uses || 0) > CG_REUSE * 2) { if (probe) probe.rejected.add(camKey(f.cam)); } else {
                    const room = info.floorOf(lit) || null;
                    const fig = f.pics[seeAt] || b0;
                    const verdict = room && info.figure ? info.figure(fig.name) : 'ok';
                    // Слои под прозрачной CG (fromUnder) экран не закрывают: чёрная подложка под ней — и комнаты не видно
                    const unders = room && info.figure && info.figure.solid ? f.pics.slice(base, seeAt).map((p) => [p, info.figure.solid(p.name)]) : [];
                    if (room && info.figAsk) for (const [p, v] of [[fig, verdict === null ? null : true], ...unders]) if (v === null) info.figAsk.add(String(p.name).toLowerCase());
                    // Врезка по имени, бюст или стоячая поза по имени и картинка, которую экран режет, — без комнаты. Замера рамки нет — рамка всего файла (строже), замер просим со сборки
                    if (room && info.figAsk && info.figure && info.figure.box) for (const p of new Set([...stack, ...shown])) if (!p.cell && info.figure.box(p.name) === null) info.figAsk.add(String(p.name).toLowerCase());
                    const fits = !info.shown || stack.every((p) => p.cell || info.shown(p) >= SHOWN_MIN);
                    // Рядом с фигурой стоит ещё один стоячий портрет (по замеру «talk» или «side»): кадр — стоячая группа разговора, а не CG
                    const standing = info.figure ? stack.some((p) => p !== fig && !p.cell && ['talk', 'side'].includes(info.figure(p.name))) : false;
                    // Врезка в рамке среди слоёв кадра (квадрат с крупным планом поверх фигуры: Zoom, 拡大図) и тёмный лист
                    // на весь экран (затемнение «Panel_Black») комнату закрывают или тянут сквозь себя неверный кусок: пол — без них
                    // Лист — только над фигурой: тёмная подложка под ней комнату оставляет (она просто темнее), лист над ней гасит картинку
                    const inset = info.figure ? [...new Set([...stack, ...shown])].some((p) => p !== fig && !p.cell && info.figure.inset && info.figure.inset(p.name))
                        || (shown.indexOf(fig) >= 0 && shown.slice(shown.indexOf(fig) + 1).some((p) => !p.cell && info.figure.dark && info.figure.dark(p.name))) : false;
                    const plain = !stack.some((p) => CUTIN_NAME.test(p.name)) && !PORTRAIT_NAME.test(fig.name.slice(fig.name.lastIndexOf('/') + 1)) && !standing && !inset;
                    if (verdict === 'ok' && unders.every(([, v]) => v === false) && fits && plain) {
                        // Сомнительное место (doubt, см. movesAway): комнату угадали — пола нет, комнаты на потом (dim) тоже. Запреты камеры
                        // (probe) — как без сомнения: правило только снимает пол и не открывает его соседним кадрам той же камеры
                        if (f.cam.doubt) { if (probe && !f.cam.dark) probe.floored.add(camKey(f.cam)); } else if (f.cam.dark) dim = room; else { floor = room; if (probe) probe.floored.add(camKey(f.cam)); }
                    }
                    // Сплошная картинка (замер «solid») комнату закрывает целиком: чёрного рядом с комнатой у неё нет, камеру она не делит
                    else if (room && probe && verdict !== 'solid' && !f.cam.dark) { probe.rejected.add(camKey(f.cam)); }
                }
            }
        }
        if (stack.length < 2 && !stack[0].cell) {
            const p = stack[0];
            const op = Number(p.op ?? 255);
            let faint = null;
            if (script && op > 0 && op <= FAINT_MAX) {
                // Что под ней — как сложил бы альбом (стопка CG или одна картинка): портреты, интерфейс и фоны не рисуем
                const below = frame.pics.slice(0, frame.pics.indexOf(p)).filter((q) => Number(q.op ?? 255) > 0 && Number(q.zx ?? 100) !== 0 && Number(q.zy ?? 100) !== 0);
                const under = below.length ? composeFrames([{ pics: below, wait: 0 }], info)[0] : null;
                const beneath = under ? (under.layers || [below.findLast((q) => q.name === under.name)]) : [];
                if (beneath.every(Boolean) && !beneath.some((q) => q.cell) && !p.cell) faint = [...beneath, p].map(({ name, x, y, o, zx, zy, op: o2 }) => ({ name, x, y, o, zx, zy, op: o2 }));
            }
            // Одна картинка с полом — склейка из одного слоя: целым файлом комнаты под ней не видно
            if (floor && !faint) {
                const layers = [{ name: p.name, x: p.x, y: p.y, o: p.o, zx: p.zx, zy: p.zy, op: p.op }];
                add(`${JSON.stringify(layers)}|${floor.key}`, { layers, floor });
                continue;
            }
            add(`=${p.name}`, { name: p.name, ...(faint ? { faint } : {}), ...(dim ? { dim } : {}) });
            continue;
        }
        const layers = stack.map(({ name, x, y, o, zx, zy, op, cell }) => ({ name, x, y, o, zx, zy, op, ...(cell ? { cell } : {}) }));
        add(floor ? `${JSON.stringify(layers)}|${floor.key}` : JSON.stringify(layers), { layers, ...(floor ? { floor } : {}), ...(dim ? { dim } : {}) });
    }
    return out;
}

// Пол из карты — у всех кадров сцены или ни у одного. Прыжок «комната → чёрное → комната» между кадрами одной сцены хуже, чем
// чёрное везде (как в галерее до полов): кадр без пола бывает снят в темноте, после переноса, с врезкой или слоем, который
// пола лишил, а «сырой» кадр — тот же файл, что показывает сценарий без камеры. Кадр без пола, у которого основа прозрачная
// (фигура на карте) или это фон-слой (нарисованная комната под фигурой), — разрыв; сплошная CG без пола (закрывает экран) и
// затемнение (faint) — нет. Есть и кадр с полом, и разрыв — пол снимаем со всех: одиночная картинка снова целым файлом, как в
// base. Сцена — группа события: её кадры (finished), картинки и анимации сценария и снимки с параллельной страницей (shots)
// Кадры сцены: finished, картинки и анимации сценария (с ветками), снимки с параллельной страницей
function floorItems(g) {
    const items = [];
    const walk = (script) => {
        for (const x of Array.isArray(script) ? script : []) {
            if (x.k === 'pic' && x.item) items.push(x.item);
            else if (x.k === 'anim') items.push(...(x.items || []).filter(Boolean));
            else if (x.k === 'choice' && Array.isArray(x.routes)) for (const r of x.routes) walk(r.script);
        }
    };
    for (const it of g.finished || []) items.push(it);
    walk(g.script);
    for (const [, list] of g.shots || []) items.push(...list);
    return items;
}
// Разрыв: кадр без пола, у которого основа прозрачная (фигура на карте). Одиночный фон-слой (name) и сплошная CG — не разрыв (кадр-
// комната сам по себе, экран закрывает); стопка с фоном-слоем внизу — разрыв (нарисованная комната под фигурой)
const floorGap = (it, info) => {
    if (it.floor || it.faint || !(it.layers || it.name)) return false;
    const k = info(it.layers && it.layers[0] ? it.layers[0].name : it.name);
    // Спрайт из многих событий (больше CG_REUSE·2) пола не получает никогда — он и не разрыв
    if (!k || (k.uses || 0) > CG_REUSE * 2) return false;
    return !!k.partial || (!!it.layers && it.layers.length > 1 && ['backdrop', 'layer'].includes(k.kind));
};
const stripFloor = (it) => {
    if (!it.floor) return;
    delete it.floor;
    if (it.layers && it.layers.length === 1 && !it.layers[0].cell) { it.name = it.layers[0].name; delete it.layers; }
};
// Кадры, что отличались только полом, сошлись в один: повтор убираем, номера снимков (shots) — на новые места
function mergeFloorless(g) {
    if (!g.finished) return;
    const keyOf = (x) => JSON.stringify(x.layers || x.name);
    const first = new Map();
    const kept = [];
    const at = g.finished.map((x) => { const k = keyOf(x); if (!first.has(k)) { first.set(k, kept.length); kept.push(x); } return first.get(k); });
    if (kept.length === g.finished.length) return;
    g.finished = kept;
    if (!g.shots) return;
    const by = new Map();
    for (const [n, list, plain] of g.shots) {
        const e = by.get(at[n]) || [at[n], [], false];
        for (const it of list) if (!e[1].some((y) => keyOf(y) === keyOf(it))) e[1].push(it);
        if (plain) e[2] = true;
        by.set(at[n], e);
    }
    g.shots = [...by.values()];
}
// Картинка, что событие упоминает, но на кадрах не показывает (mention: показ при затемнении, под шторкой, вне прогона), — не кадр с
// камерой, и пола у неё нет. Если все кадры сцены лежат на одной комнате, она получает ту же (положение — как у целой картинки на
// экране); фигура по замеру не «ok», врезка или портрет по имени — нет, и тогда она — разрыв
const floorFill = (it, info, room) => (it.dim ? it.dim.key === room.key : floorFillMention(it, info));
const floorFillMention = (it, info) => !!it.mention && !it.layers && !it.floor && !it.faint && info(it.name)?.partial === true && (!info.figure || info.figure(it.name) === 'ok')
    && !CUTIN_NAME.test(it.name) && !PORTRAIT_NAME.test(it.name.slice(it.name.lastIndexOf('/') + 1)) && !(info.figure && info.figure.inset && info.figure.inset(it.name));
function levelFloors(g, info) {
    const items = floorItems(g);
    const rooms = new Map(items.filter((it) => it.floor).map((it) => [it.floor.key, it.floor]));
    if (!rooms.size) return false;
    const gaps = items.filter((it) => floorGap(it, info));
    if (!gaps.length) return false;
    // Все кадры на одной комнате, а разрыв — только упомянутые картинки: кладём им эту комнату, остальное не трогаем
    if (rooms.size === 1 && gaps.every((it) => floorFill(it, info, [...rooms.values()][0]))) {
        const [room] = rooms.values();
        for (const it of gaps) {
            if (!it.layers) { it.layers = [{ name: it.name, x: 0, y: 0, o: undefined, zx: 100, zy: 100, op: 255 }]; delete it.name; }
            it.floor = room;
            delete it.mention; delete it.dim;
        }
        return false;
    }
    for (const it of items) stripFloor(it);
    mergeFloorless(g);
    return true;
}
// Сцена-панель: CG нет, а событие кладёт друг на друга детали в одном месте экрана — тело, лицо, «искры», поверх
// интерфейс боя (так рисуют бои Wren and Lumi — справа, x=648). Основа — нижняя деталь (персонаж или
// слой); сверху — детали на том же месте (±PANEL_NEAR). Сколько сцен их показывает, не важно: боевую сцену зовут
// десятки событий (у «тела гоблина» — 73), как и портрет разговора. Имена здесь тоже не
// судят: «face», «normal» в панели — её часть. Сцена ли это или портрет с лицом поверх — решает распознавание (сборка
// делает из неё альбом, только когда оно уверенно видит сцену, см. visionProbe в gallery.js)
const PANEL_NEAR = 64;
function panelStack(pics, info) {
    // Врезка в рамке (framed) для панели — по-прежнему слой: её кадры не должны меняться от того, что в альбомах она CG
    const kind = (p) => { const k = info(p.name); return k?.framed ? 'layer' : k?.kind; };
    const at = pics.findIndex((p) => ['portrait', 'layer'].includes(kind(p)) && !p.cell);
    if (at < 0) return null;
    const b = pics[at];
    const near = (p) => Math.abs((Number(p.x) || 0) - (Number(b.x) || 0)) <= PANEL_NEAR && Math.abs((Number(p.y) || 0) - (Number(b.y) || 0)) <= PANEL_NEAR && !!p.o === !!b.o;
    const rest = pics.slice(at + 1).filter((p) => near(p) && ['portrait', 'layer', 'cg', 'other'].includes(kind(p)));
    // Под первой деталью, на том же месте, бывает CG, на котором её рисуют (тело, комната): его показывают многие события —
    // считалось «не CG», и стопка начиналась с лица или рта, парящих на чёрном. Это основа кадра, берём её со всем, что
    // лежит между ней и деталью. Только у кадра, который и без неё стопка (две детали и больше): новых кадров из одиночных
    // картинок не добавляем. Картинка в другом месте экрана (логотип, интерфейс) под деталью не лежит
    const under = rest.length ? pics.slice(0, at).filter((p) => kind(p) === 'cg' && !p.cell && Number(p.op ?? 255) >= 255 && near(p)) : [];
    const stack = [...under, b, ...rest];
    // Сколько деталей в начале добавлено как основа: composeFrames по ним помнит прежний вид кадра
    stack.under = under.length;
    return stack.length >= 2 ? stack : null;
}

// Анимация в событии — кадры подряд без реплик, каждый стоит не дольше ANIM_WAIT: три разных и больше, или два,
// если событие крутит их в цикле (поршень «туда-обратно»). Реплика или долгая пауза — конец клипа. Кадры анимации
// плагина — клип сами по себе (плагин крутит их и под репликами, и медленнее). Две картинки, что сменяют друг друга без
// цикла (A B A B…), — анимация, если смена повторилась (SWAP_MIN показов) и каждый стоит не дольше SWAP_WAIT: поршень,
// который событие расписало командами подряд. Те же две картинки под репликами (смена выражения, страницы) — не анимация.
// blink(a, b) — мигание ли эти два кадра (analyze судит по готовым склейкам: верхняя плотная картинка закрывает нижнюю)
const frameSig = (f) => f.pics.map((p) => `${p.name}@${p.x},${p.y},${p.zx},${p.zy},${p.op}${p.cell ? `#${p.cell.i}` : ''}`).join('|');
function clipsOf(frames, blinkOf = null) {
    const out = [];
    let cur = [];
    const flush = () => {
        const distinct = new Set(cur.map(frameSig)).size;
        if (distinct >= 3 || (distinct >= 2 && cur.every((f) => f.loop || f.anim))) out.push(cur);
        cur = [];
    };
    for (const f of frames) {
        const anim = !!f.anim;
        // Ветка выбора — свой клип: в игре она выполнялась одна, и соседняя анимация к ней не относится
        if (cur.length && (!!cur[0].anim !== anim || (cur[0].arm || 0) !== (f.arm || 0))) flush();
        if (anim || (!f.msg && f.wait > 0 && f.wait <= ANIM_WAIT)) cur.push(f);
        else flush();
    }
    flush();
    // Смена двух картинок: ряд, где каждый кадр — тот же, что два шага назад, и не тот, что прямо перед ним
    const taken = new Set(out.flat());
    // Каждый из двух кадров показывает то, чего нет в другом: значок, что гаснет и загорается поверх того же фона (прозрачность
    // 0 и 255 — «мигает» предмет в лавке), или та же картинка на другом месте — не смена картинок, а мигание
    const seen = (f) => new Set(f.pics.filter((p) => Number(p.op ?? 255) > 0).map((p) => `${p.name}#${p.cell ? p.cell.i : ''}`));
    const blink = blinkOf || ((a, b) => { const x = seen(a); const y = seen(b); return [...x].every((n) => y.has(n)) || [...y].every((n) => x.has(n)); });
    let run = [];
    const close = () => {
        if (run.length >= SWAP_MIN && !blink(run[0], run[1])) { run.swap = true; out.push(run); }
        run = [];
    };
    for (const f of frames) {
        // Кадр без паузы и без реплики (снимок на конце ветки «Если», картинка, которую тут же сменили) игрок не видит: смену он
        // не прерывает. Иначе поршень, что событие крутит в цикле по веткам «Если … иначе», рвался на куски по два кадра
        if (!taken.has(f) && !f.anim && !f.msg && !(f.wait > 0)) continue;
        if (taken.has(f) || f.anim || f.msg || !(f.wait > 0 && f.wait <= SWAP_WAIT)) { close(); continue; }
        const sig = frameSig(f);
        if (run.length && (run[0].arm || 0) !== (f.arm || 0)) close();
        if (run.length && (sig === frameSig(run[run.length - 1]) || (run.length >= 2 && sig !== frameSig(run[run.length - 2])))) close();
        run.push(f);
    }
    close();
    // Клипы — в порядке событий: альбом и сцены идут, как их показывает игра
    const at = new Map(frames.map((f, i) => [f, i]));
    return out.sort((a, b) => at.get(a[0]) - at.get(b[0]));
}

// Первая строка реплики без кодов («\C[2]», «\N[1]»)
// «\n<Имя>» / «\n» — окно имени говорящего (плагины сообщений), «\nc<…>», «\nr<…>» — оно же по центру и справа (YEP):
// имя тоже убираем, оно не название сцены
// Односимвольные коды окна («\.» пауза, «\!» ждать клавишу, «\{» крупнее, «\G») и чужие плагинные вроде «\-»: буква или знак
// пунктуации ASCII после обратной косой — не текст. Скобки и сама косая не входят: «\\[» не код, «\\\\» — буква косой
const CODE1 = '\\\\[A-Za-z\\x21-\\x2f\\x3a-\\x40\\x5e-\\x60\\x7b-\\x7e]';
const cleanLine = (s) => String(s || '').replace(/\\n[lcr]?<[^>]*>/gi, '').replace(new RegExp('\\\\[A-Za-z]+\\[[^\\]]*\\]|' + CODE1 + '|[<>【】「」『』]', 'g'), '').trim();
// Строка — только подпись говорящего: «Имя:», «【Имя】», «\n<Имя>»: название сцены из неё не берём, ищем строку с текстом
const LABEL_ROW = /^\s*(?:(?:\\n[lcr]?<[^>]*>|【[^】]*】|[^\s:：「『"“（(]{1,24}[:：])\s*)+$/;
function firstText(list) {
    for (const c of list || []) {
        if (!c || c.code !== 401) continue;
        const raw = String(c.parameters && c.parameters[0] || '');
        if (LABEL_ROW.test(raw)) continue;
        // «【Имя】Текст» в одной строке — название из текста после имени
        const t = cleanLine(raw.replace(/^\s*【[^】]*】/, ''));
        if (/[\p{L}\p{N}]{2,}/u.test(t)) return t.slice(0, 60);
    }
    return '';
}

// Реплика для плеера галереи: { who, text } из строк окна сообщения (как в игре, с кодами). Говорящего даёт окно имени
// (MZ, name), иначе первая строка: «\n<Имя>» (и «\nc<…>», «\nr<…>»), «【Имя】» или одно «Имя:» над текстом. Коды (цвет, значки, скорость) убираем,
// слова оставляем; «\V[n]» — значение переменной, которое событие успело поставить (vars), «\N[n]» — имя героя (actors); «\P[n]» — участник отряда, номер зависит от состава, код просто убираем
// Имя одно в первой строке, а реплика в кавычках — во второй («Ilse Hart» + «"Ah…"»): это тоже говорящий, иначе склейка
// латинских строк приклеила бы имя к реплике. Только короткая строка без знаков предложения, слова с заглавной — так
// «Suddenly, the door.» и «Recall the memories of» остаются текстом (замер по сценам prod: имя нашлось в 86 % строк вместо 77 %)
// Говорящего ищет общий разбор подписи (utils/speaker.js) — тот же, что у прохода людей: ряд «Кто в сцене» и список людей не
// расходятся. dict — словарь подписей игры (проход людей, services/speakers.js): по нему «Имя: текст», «【Имя】текст» и имя строкой
// без кавычки — подписи в игре, которая так пишет; без словаря — только однозначные формы. Значение \V[n], которого сцена не ставила, —
// одно по всей игре (dict.vars); герой-ячейка (dict.generic) без имени от сцены — никто, а не «Generic Name 1»
function speech(lines, name = '', vars = {}, actors = [], dict = null) {
    const cast = Array.isArray(actors) ? actors : [];
    const env = {
        varOf: (n) => (vars && vars[n] !== undefined && vars[n] !== null ? vars[n] : dict?.vars?.[n]),
        actorOf: (n) => {
            const v = cast[n];
            if (v === undefined || v === null) return '';
            return dict?.generic && dict.generic[n] !== undefined && v === dict.generic[n] ? '' : v;
        },
        dict,
    };
    const plain = (t) => t.replace(new RegExp('\\\\[A-Za-z]+\\[[^\\]]*\\]|' + CODE1, 'g'), '').trim();
    const r = speaker.parse(name, lines, env);
    // Строка окна кончилась посреди латинской фразы — продолжение той же фразы (окно игры узкое, плеер широкий)
    const text = r.rows.map(plain).reduce((out, row, i) => out + (i ? (/[A-Za-z0-9,;:'-]$/.test(out) && /^[A-Za-z0-9'"(]/.test(row) ? ' ' : '\n') : '') + row, '').replace(/^\n+|\n+$/g, '');
    return { who: r.who, text };
}

// Прежний разбор реплики — замороженная копия, только для старого отпечатка названий сцен (sceneTitles.inputOf: оплаченное название,
// найденное по нему, переезжает на новый отпечаток). Убрать вместе со следующей версией scene-titles.json
const NAME_ROW = /[.,!?…。、！？，:：「『"“（(♡♥~～*]/;
const QUOTE_ROW = /^\s*[「『"“(（[]/;
function speechLegacy(lines, name = '', vars = {}, actors = []) {
    // Как convertEscapeCharacters игры: значение переменной само может нести коды («\x1bN[14]» — ESC вместо косой, его ставит
    // скрипт события), поэтому ESC приводим к косой и подставляем \V[n] повторно, пока они появляются (предел — от самоссылки)
    const slash = (t) => String(t ?? '').replace(/\x1b/g, '\\');
    const fill = (t) => {
        let s = slash(t);
        for (let i = 0; i < 5 && /\\v\[\d+\]/i.test(s); i++) s = s.replace(/\\v\[(\d+)\]/gi, (m, n) => slash(vars[n] ?? '?'));
        return s.replace(/\\n\[(\d+)\]/gi, (m, n) => actors[n] ?? '');
    };
    const plain = (t) => t.replace(new RegExp('\\\\[A-Za-z]+\\[[^\\]]*\\]|' + CODE1, 'g'), '').trim();
    const rows = lines.flatMap((l) => fill(l).split(/\r?\n/));
    let who = plain(fill(name));
    // Окно имени — всегда из текста, даже пустое («\nc<>») или при имени из MZ: иначе в реплике остаётся «c<>»
    const box = rows.length ? /^\s*(?:\\[A-Za-z]+\[\d+\]\s*)*\\n[lcr]?<([^>]*)>/i.exec(rows[0]) : null;
    if (box) { if (!who) who = plain(box[1]); rows[0] = rows[0].slice(box[0].length); }
    if (!who && !box && rows.length) {
        let m;
        const r0 = plain(rows[0]);
        const lead = r0.replace(/^[◆■●▼★☆◇□]+\s*/, '');
        // Концовка или заголовок над текстом («BAD END 4», «【TIPS】») — не говорящий, строка остаётся в реплике (sceneCast.notName)
        if ((m = /^【([^】]{1,30})】\s*([\s\S]*)$/.exec(r0)) && !notName(m[1])) { who = m[1].trim(); rows[0] = m[2]; }
        else if (rows.length > 1 && (m = /^([^\s:：「『"“（(]{1,24})[:：]$/.exec(r0)) && !notName(m[1])) { who = m[1]; rows.shift(); }
        else if (rows.length > 1 && lead && Array.from(lead).length <= 24 && lead.split(/\s+/).length <= 4 && !NAME_ROW.test(lead) && !notName(lead)
            && /\p{L}/u.test(lead) && !/(?:^|\s)\p{Ll}/u.test(lead) && QUOTE_ROW.test(plain(rows[1]))) { who = lead; rows.shift(); }
    }
    // Строка окна кончилась посреди латинской фразы — продолжение той же фразы (окно игры узкое, плеер широкий)
    const text = rows.map(plain).reduce((out, row, i) => out + (i ? (/[A-Za-z0-9,;:'-]$/.test(out) && /^[A-Za-z0-9'"(]/.test(row) ? ' ' : '\n') : '') + row, '').replace(/^\n+|\n+$/g, '');
    return { who, text };
}

// Название сцены: имя события, если оно человеческое (не «EV012», не номер, не «测试»/«test»), иначе первая
// реплика, иначе карта
// Тестовые и отладочные карты разработчика («测试», «Debug Room»): копии сцен — в последнюю очередь
const TEST_MAP = /test|テスト|测试|測試|debug|デバッグ|调试/i;
// Служебное имя события: «EV012», «EV010s», «a3», «pic_12», номер, «测试»/«test», «Common Event 3», «コモンイベント», «Event», «Scene 2», «新規», «Untitled»
const NO_NAME = /^(?:(?:EV|测试|測試|テスト|test|aa+|common\s*events?|コモンイベント|イベント|events?|scenes?|シーン|新規|new|untitled|無題|名称未設定)[\s\-_.]*\d*|[a-z]{1,2}\d+[a-z]?|[a-z]{1,4}[_-]\d+[a-z]?|\d+|\s*)$/i;
// Значки прохождения в названии («√ ○ △»: сделано, не сделано…) — не часть имени; слитное «SceneKohanaGarden» — слова по заглавным
const MARKS = /[√○△]/g;
function plainTitle(t) {
    const s = String(t || '').replace(MARKS, '').trim();
    return /\s/.test(s) ? s : s.replace(/([a-z]{2,})(?=[A-Z][a-z])/g, '$1 ');
}
function sceneTitle(s, i) {
    const own = plainTitle(cleanLine(s.name));
    const where = plainTitle(cleanLine(s.where));
    return ((!NO_NAME.test(own) ? own : '') || firstText(s.raw || s.list) || (!NO_NAME.test(where) && !TEST_MAP.test(where) ? where : '') || `#${i + 1}`).slice(0, 80);
}

// Служебное «название»: вопрос игроку («Продолжить?», «Пропустить?») или название карты с этажом («Old Fortress - B1», «洞窟 3F»).
// Для гостевых сцен, которым имя берётся из первой реплики: у сцены без своего имени эта строка не название
const SERVICE_TITLE = /[?？]\s*$|[\s\-–—]+(?:[BF]\d+|\d+F|B\d+F|地下\d+階?)\s*$/i;
const TITLE_REPEAT = 3;
function retitle(groups, sources) {
    const byId = new Map(sources.map((s) => [s.id, s]));
    const key = (t) => String(t).trim().toLowerCase();
    const count = new Map();
    for (const g of groups) count.set(key(g.title), (count.get(key(g.title)) || 0) + 1);
    const whoOf = (g) => {
        const x = (g.script || []).find((y) => y.k === 'say');
        return x ? cleanLine(speech(x.l || [], x.n || '', x.v || {}).who) : '';
    };
    const todo = groups.filter((g) => count.get(key(g.title)) >= TITLE_REPEAT || (whoOf(g) && key(whoOf(g)) === key(g.title)));
    for (const g of todo) {
        const where = plainTitle(cleanLine(byId.get(g.id)?.where));
        if (where && !NO_NAME.test(where) && !TEST_MAP.test(where) && key(where) !== key(g.title)) g.title = `${g.title} — ${where}`.slice(0, 80);
    }
    // Всё ещё одинаковые: второй, третий… — с номером
    const seen = new Map();
    for (const g of todo) {
        const k = key(g.title);
        const n = (seen.get(k) || 0) + 1;
        seen.set(k, n);
        if (n > 1) g.title = `${g.title} (${n})`.slice(0, 80);
    }
}

function guestTitle(title, script) {
    if (!SERVICE_TITLE.test(title || '')) return title;
    for (const x of script || []) {
        if (x.k !== 'say') continue;
        const t = cleanLine(speech(x.l || [], x.n || '', x.v || {}).text.split('\n')[0]);
        if (/[\p{L}\p{N}]{2,}/u.test(t) && !SERVICE_TITLE.test(t)) return t.slice(0, 60);
    }
    return title;
}

// Кадры анимации для сценария: пустое (null) — кадр, из которого картинки не сложились; его время получает предыдущий кадр
// той же части (разгон — [0, r), круг — [r, …)), а если такого нет — следующий. Одинаковые подряд кадры сливаются. Весь
// разгон исчез — звуки круга сдвигаются на его длину. Меньше двух разных кадров — null (анимации нет, останется картинка).
// same(a, b) — одинаковы ли кадры; s — [[время, звук]]; ring — остались ли в круге хотя бы два кадра
function squash(items, d, r = 0, x = null, s = [], same = (a, b) => a === b) {
    const out = [];
    const carry = [0, 0];
    items.forEach((it, k) => {
        const part = k < r ? 0 : 1;
        const last = out[out.length - 1];
        if (it == null) {
            if (last && last.part === part) last.d += d[k]; else carry[part] += d[k];
            return;
        }
        const len = d[k] + carry[part];
        carry[part] = 0;
        if (last && last.part === part && same(last.item, it)) last.d += len; else out.push({ item: it, d: len, x: (x && x[k]) || 0, part });
    });
    if (out.length < 2 || out.every((o) => same(o.item, out[0].item))) return null;
    const intro = out.filter((o) => o.part === 0).length;
    const lost = r > 0 && !intro ? d.slice(0, r).reduce((a, b) => a + b, 0) : 0;
    return {
        items: out.map((o) => o.item), d: out.map((o) => o.d), r: intro, x: out.map((o) => o.x),
        s: (s || []).map(([t, se]) => [lost ? Math.max(0, t - lost) : t, se]), ring: out.length - intro >= 2,
    };
}

// Затемнения в готовых шагах сценария (после индексов файлов). Оставляем пары «затемнение — появление», под которыми что-то
// сменилось (реплика или картинка), но не слишком много: длинная сцена под чёрным — это мы потеряли возврат, а не затемнение.
// Лишнее убираем вместе с паузой, что идёт сразу за ним. Незакрытое в конце не оставляем: сцена кончается картинкой, а не
// чёрным. Шаги не меняются — ответ новый массив (или тот же, если убирать нечего)
const FADE_LINES = 5;        // реплик и выборов под чёрным: больше — пару убираем
const FADE_PICS = 2;         // смен картинки под чёрным: больше — тоже
function fades(steps) {
    const drop = new Set();
    const kill = (at) => {
        drop.add(at);
        const w = steps[at + 1];
        if (w && w.k === 'wait' && w.n === steps[at].n) drop.add(at + 1);
    };
    let open = -1;
    let lines = 0;
    let pics = 0;
    let vis = null;
    let vv = '[]';
    steps.forEach((x, i) => {
        // Ролики другие под чёрным — тоже смена картинки
        if (x.k === 'vid') {
            const key = JSON.stringify(x.v.map((v) => [v.s, v.i ?? v.f]));
            if (key !== vv) { vv = key; if (open >= 0) pics++; }
            return;
        }
        // Врезка Spine или Live2D, что появилась или ушла под чёрным, — тоже смена картинки
        if (isRig(x)) { if (open >= 0) pics++; return; }
        if (x.k === 'pic' || x.k === 'anim') {
            // Картинка и сразу её же анимация — одна смена
            const nx = steps[i + 1];
            if (x.k === 'pic' && nx && nx.k === 'anim' && nx.f[0] === x.i) return;
            const key = x.k === 'pic' ? `p${x.i}` : `a${JSON.stringify([x.f, x.d])}`;
            if (key !== vis) { vis = key; if (open >= 0) pics++; }
            return;
        }
        if (x.k === 'say' || x.k === 'choice') { if (open >= 0) lines++; return; }
        if (x.k !== 'fx' || x.t !== 'fade') return;
        if (x.o) {
            if (open >= 0) kill(i); else { open = i; lines = 0; pics = 0; }
            return;
        }
        if (open < 0) { kill(i); return; }
        if (!(lines + pics) || lines > FADE_LINES || pics > FADE_PICS) { kill(open); kill(i); }
        open = -1;
    });
    if (open >= 0) kill(open);
    return drop.size ? steps.filter((_, i) => !drop.has(i)) : steps;
}

// Ролик, что появился и сменился или ушёл, пока не было ни реплики, ни звука, ни ожидания, игрок не увидел бы и в игре: плеер
// зря убрал бы CG на миг. Его шаг выкидываем, следующий шаг vid несёт полное состояние. Зовём после fades(): затемнение,
// которое оно выкинуло, паузу между роликами уже не держит
function blinks(steps) {
    return steps.filter((x, i) => {
        if (x.k !== 'vid' || !x.v.length) return true;
        for (let j = i + 1; j < steps.length; j++) {
            const k = steps[j].k;
            if (k === 'say' || k === 'snd' || k === 'wait' || k === 'vwait' || k === 'choice') return true;
            if (k === 'vid') return false;
        }
        return true;
    });
}

// Сценарий сцены: шаги runList, где состояние экрана («pics») заменено готовой картинкой так же, как её сложил альбом
// (composeFrames), а анимация («anim») — готовыми кадрами. Без реплик и звука смотреть нечего — сценария нет.
// Ролики (шаг vid): виден тот, над которым склейка ничего не кладёт — склейка картинок под ним та же, что всех (иначе в
// игре его закрывает CG или слои персонажа; интерфейс и портреты вне склейки его не закрывают). PKD «под картинками» —
// только когда склейки нет. Ролик есть, а картинки под ним нет — прошлую CG плеер убирает ({ k: 'pic', item: null });
// ролики ушли, а картинки так и нет — снова прошлая CG («картинка не меняется», как без роликов). Целая картинка под
// видимым роликом получает at — своё место на экране игры: ролик стоит в тех же координатах, и картинка должна лечь так же
// whole — маршрут ветки выбора: он нужен целиком, даже без своих реплик и картинок (меню, где у варианта пусто)
function scriptOf(steps, info, panel, whole = false) {
    if (!whole && !steps.some((x) => x.k === 'say' || x.k === 'snd')) return {};
    // Врезка Spine кладётся по месту картинки на экране игры: целой картинке в сценарии с шагом spine дописываем это место
    // (gallery.js превращает его в прямоугольник box). Сценариям без Spine оно не нужно — они остаются прежними байт в байт
    const spiny = steps.some(isRig);
    const out = [];
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    // script — бледные картинки (faint) только у шагов «pics»; кадры анимации (клетки листа, циклы страниц) остаются как были
    // cam — камера экрана (шаг pics или anim): под прозрачной фигурой пол из карты, как у кадров альбома
    const compose = (list, script = false, cam = null) => { const it = composeFrames([{ pics: list, wait: 0, ...(cam ? { cam } : {}) }], info, panel, script)[0] || null; if (it) delete it.par; return it; };
    let cam = null;
    let faintOn = false;         // показанная картинка собрана с бледными слоями (шаг «pics»): сравниваем её так же
    let pics = [];
    let vids = [];
    let item = null;
    let shown;                   // что держит плеер: undefined — ещё ничего, null — убрали, иначе картинка
    let held = null;
    let atOn = false;            // показанная целая картинка уже с at
    let lastV = '[]';
    let animUp = false;          // последний шаг экрана — анимация (она играет, пока её не сменит другой шаг)
    const visible = () => {
        if (!vids.length) return [];
        const all = JSON.stringify(item);
        return vids.filter((v) => (v.s[0] === 'p' ? JSON.stringify(compose(pics.filter((q) => q.n < Number(v.s.slice(1))), faintOn, cam)) === all : v.low ? !item : true));
    };
    const placeOf = (it) => {
        const q = pics.find((c) => c.name === it.name);
        return { x: Number(q?.x) || 0, y: Number(q?.y) || 0, o: q?.o ? 1 : 0, zx: Number(q?.zx ?? 100), zy: Number(q?.zy ?? 100), op: Number(q?.op ?? 255) };
    };
    // Порядок: убрать картинку — до ролика, место картинки — вместе с ним, прежняя картинка — после ухода роликов
    const flush = () => {
        const vis = visible();
        if (vis.length && !item && shown) { out.push({ k: 'pic', item: null }); shown = null; animUp = false; }
        if (vis.length && item && item.name && !atOn) {
            // Картинку только что показали шагом выше — место дописываем ему, иначе вторым шагом. Метки веток (opt, join)
            // не шаги: главный путь с ними тот же, что без них
            let li = out.length - 1;
            while (li >= 0 && MARK.has(out[li].k)) li--;
            const last = out[li];
            if (last && last.k === 'pic' && last.item === item) last.at = placeOf(item); else out.push({ k: 'pic', item, at: placeOf(item) });
            atOn = true;
        }
        // «Свой» (own) — пометка для сцен-гостей: одинаковые ролики, что разошлись только ею, — не новый шаг
        const key = JSON.stringify(vis.map(({ own, ...v }) => v));
        if (key !== lastV) { lastV = key; out.push({ k: 'vid', v: vis }); }
        if (!vis.length && shown === null && held) { out.push({ k: 'pic', item: held }); shown = held; animUp = false; }
    };
    for (const x of steps) {
        if (x.k === 'anim') {
            // Чужой вид анимации (кадры без ячеек) пропускаем, а не падаем
            if (!Array.isArray(x.cells) || !Array.isArray(x.d) || x.cells.length !== x.d.length) continue;
            cam = x.cam || null;
            const items = x.cells.map((cell) => compose(cell, false, cam));
            const q = squash(items, x.d, x.r || 0, x.x, x.s, same);
            // Экран для роликов — по последнему кадру анимации
            pics = x.cells[x.cells.length - 1];
            item = items.findLast(Boolean) || null;
            faintOn = false;
            atOn = false;
            if (!q) { if (item) { out.push({ k: 'pic', item }); held = item; animUp = false; } } else { out.push({ k: 'anim', items: q.items, d: q.d, loop: !!x.loop && q.ring, ...(q.r ? { r: q.r } : {}), ...(x.x ? { x: q.x } : {}), ...(q.s.length ? { s: q.s } : {}), ...(x.par ? { par: true } : {}) }); animUp = true; }
            if (item) shown = item;
            flush();
            continue;
        }
        if (x.k === 'vid') { vids = x.v; flush(); continue; }
        // Камера сменилась под теми же картинками (карта, тон): экран складываем заново, шаг — только если картинка другая
        if (x.k === 'cam') {
            cam = x.cam || null;
            if (!faintOn || !pics.length) continue;
            const it = compose(pics, true, cam);
            if (it && !same(it, item)) { item = it; out.push({ k: 'pic', item }); shown = item; held = item; atOn = false; animUp = false; }
            continue;
        }
        // Выбор с ветками (analyze: alts) — маршрут каждого варианта целиком (до выбора, ветка, продолжение, с метками):
        // картинки, ролики и место картинки в нём решаются в его собственном окружении
        if (x.k === 'choice' && x.alts) {
            const { alts, ...y } = x;
            out.push({ ...y, routes: alts.map((a) => ({ n: a.n, script: scriptOf(a.scenario, info, panel, true).script })) });
            continue;
        }
        if (x.k !== 'pics') { out.push(x); continue; }
        pics = x.pics;
        cam = x.cam || null;
        item = compose(pics, true, cam);
        faintOn = true;
        if (item && item.name && spiny) {
            const q = x.pics.filter((c) => Number(c.op ?? 255) > 0 && c.name === item.name).pop();
            if (q) item.geo = [Number(q.x) || 0, Number(q.y) || 0, q.o || 0, Number(q.zx ?? 100), Number(q.zy ?? 100)];
        }
        if (item) {
            const at = item.name && visible().length ? placeOf(item) : null;
            out.push({ k: 'pic', item, ...(at ? { at } : {}), ...(x.decor ? { decor: true } : {}) });
            shown = item;
            held = item;
            atOn = !!at;
            animUp = false;
        } else if (x.erased && animUp && !visible().length) {
            // Шла анимация, а её картинки сцена стёрла или погасила (шаг erased из runList; остались разве что портреты): игра её
            // больше не показывает — плеер убирает картинку. Только по erased: экран, из которого склейка не вышла по другой
            // причине (под видимой анимацией слои без основы, одни части), в игре не пуст — там картинка остаётся, как раньше.
            // Прошлую CG не возвращаем: её игра тоже стёрла (held — ролики ушли). Под роликом картинку убирает flush, как раньше
            out.push({ k: 'pic', item: null, stop: true });
            shown = null;
            held = null;
            animUp = false;
        }
        flush();
    }
    // Остановка анимации — шаг, только если под пустым экраном что-то говорят: до следующей картинки (анимации) или до конца
    // сцены есть реплика или выбор. Иначе чёрный экран мигнул бы посреди сцены, а сцена кончалась бы чёрным, а не картинкой
    // (как с затемнением в fades). Каждую остановку — по своему куску: их в сцене бывает несколько
    const said = (i) => {
        for (let j = i + 1; j < out.length; j++) {
            const k = out[j].k;
            if (k === 'say' || k === 'choice') return true;
            if (k === 'pic' || k === 'anim') return false;
        }
        return false;
    };
    for (let i = out.length - 1; i >= 0; i--) {
        if (out[i].k !== 'pic' || !out[i].stop) continue;
        if (said(i)) delete out[i].stop; else out.splice(i, 1);
    }
    return whole || out.some((x) => (x.k === 'pic' && x.item) || x.k === 'anim' || (x.k === 'vid' && x.v.length)) ? { script: out } : {};
}

// Картинки шага сценария, которые показывает сама сцена: по ним решают, чей альбом по имени она занимает. Анимацию со
// страницами (par) не считаем: сцена, у которой на экране одни картинки страницы, иначе забрала бы её альбом по имени
const shownItems = (x) => (x.k === 'pic' ? (x.item ? [x.item] : []) : x.k === 'anim' && !x.par && Array.isArray(x.items) ? x.items : []);

// Сцена из одних роликов: сколько реплик идёт под своими роликами сцены (свой — включило само событие; сцены — не «стоит
// персонаж»: scene(f) ложно) и какие это ролики. Нужно VSCENE_LINES реплик. core — эти реплики (строки окна): по ним узнают
// ту же сцену в другом событии (копия в комнате воспоминаний)
function videoScene(script, scene) {
    let on = [];
    const core = [];
    const own = [];
    for (const x of script || []) {
        if (x.k === 'vid') on = x.v.filter((v) => v.own && scene(v.f));
        else if (x.k === 'say' && on.length) { core.push(JSON.stringify(x.l)); for (const v of on) if (!own.includes(v.f)) own.push(v.f); }
    }
    return core.length >= VSCENE_LINES ? { lines: core.length, own, core } : null;
}

// Сцена с анимацией: в сценарии играет анимация из кадров (со страницами — нет: это петли страниц) и идут реплики с текстом.
// core — все реплики сцены (строки окна, как у сценариев в альбомах): по ним узнают ту же сцену на другой странице или карте.
// Кадры, где играет сцена, собирает gallery.js (он знает файлы); боевая анимация без реплик сценой не становится
function animScene(script) {
    if (!(script || []).some((x) => x.k === 'anim' && !x.par && Array.isArray(x.items) && x.items.length >= 2)) return null;
    return readable(script) >= ASCENE_LINES ? { lines: readable(script), core: sayLines(script) } : null;
}
// Реплики сценария — строки окна (все, как в сценариях альбомов: так одну сцену сверяют с чужим сценарием)
function sayLines(script) {
    return (script || []).filter((x) => x.k === 'say').map((x) => JSON.stringify(x.l));
}
// Сколько реплик можно прочесть: пустые окна и одни коды «\M[…]» плеер пропускает
function readable(script) {
    return (script || []).filter((x) => x.k === 'say' && speech(x.l || [], x.n || '', x.v || {}).text).length;
}

// Сценарий без Spine: шаги spine и место картинки geo (оно нужно только врезке); маршруты веток выбора — так же
function noSpine(steps) {
    return steps.filter((x) => !isRig(x)).map((x) => (x.k === 'pic' && x.item && x.item.geo ? { ...x, item: (({ geo, ...rest }) => rest)(x.item) }
        : x.k === 'choice' && x.routes ? { ...x, routes: x.routes.map((r) => ({ ...r, script: noSpine(r.script) })) } : x));
}
// Есть ли в сценарии шаги Spine или Live2D — и в маршрутах веток выбора
const rigIn = (steps) => steps.some((x) => isRig(x) || (x.k === 'choice' && Array.isArray(x.routes) && x.routes.some((r) => rigIn(r.script))));

// --- Ветки выбора в готовом сценарии (файл сценария и ответ плеера). У шага choice b[k] — шаги варианта k: null — главная
// ветка (она идёт дальше в том же списке до метки join с тем же c), [] — вариант сразу ведёт к продолжению, «copy» и «big» —
// вариант не показываем. Решения сборки (кому альбом, читается ли сцена, гости) читают только верхний список
const branchesOf = (x) => (x && x.k === 'choice' && Array.isArray(x.b) ? x.b : null);
// Обход шагов вместе с ветками: шаг, потом шаги его веток (вглубь)
function eachStep(steps, fn) {
    for (const x of Array.isArray(steps) ? steps : []) {
        fn(x);
        const b = branchesOf(x);
        if (b) for (const v of b) if (Array.isArray(v)) eachStep(v, fn);
    }
}
// То же с заменой: fn(шаг) → новый шаг или null (выкинуть); ветки шага проходят тем же fn
function mapSteps(steps, fn) {
    const out = [];
    for (const x of Array.isArray(steps) ? steps : []) {
        const y = fn(x);
        if (y == null) continue;
        const b = branchesOf(x);
        out.push(b ? { ...y, b: b.map((v) => (Array.isArray(v) ? mapSteps(v, fn) : v)) } : y);
    }
    return out;
}
// Номера остановок (реплика и выбор) — одно правило с плеером (frontend/src/sceneRoute.js): сначала все остановки верхнего
// списка по порядку (ровно прежние номера — старый индекс поиска и старый плеер не сбиваются), потом остановки веток: выборы
// по порядку, у каждого варианты по порядку, у варианта — так же (его остановки, потом его ветки). Ответ — [{ x, s }]: шаг и
// состояние fold(состояние, шаг) на нём; ветка начинает с состояния на своём выборе
function stopOrder(steps, fold = null, init = null) {
    const out = [];
    const level = (list, s0) => {
        const forks = [];
        let s = s0;
        for (const x of Array.isArray(list) ? list : []) {
            if (fold) s = fold(s, x);
            if (x.k === 'say' || x.k === 'choice') out.push({ x, s });
            if (branchesOf(x)) forks.push([x, s]);
        }
        for (const [x, s1] of forks) for (const v of x.b) if (Array.isArray(v)) level(v, s1);
    };
    level(steps, init);
    return out;
}
// Номер остановки реплики line (сырые строки файла игры через «\n» — как ключ перевода и строка «Кто есть кто») — по stopOrder плеера.
// Реплика, у которой после кодов текста нет, плееру не отдаётся (gallery.scene) и номера не занимает. Таких реплик несколько
// (повтор «あっ…»), — ближайшая к near. Нет такой — -1
function stopOfLine(steps, line, near = 0, actors = []) {
    let no = 0;
    let best = -1;
    for (const { x } of stopOrder(steps)) {
        if (x.k === 'say') {
            const cast = x.a ? Object.assign([...(actors || [])], x.a) : actors || [];
            if (!speech(x.l, x.n || '', x.v, cast).text) continue;
            if (x.l.join('\n') === line && (best < 0 || Math.abs(no - near) < Math.abs(best - near))) best = no;
        }
        no++;
    }
    return best;
}
// «Без спойлеров»: реплика в ветке, которую человек в игре не выбирал (lk у выбора — закрытые варианты, sceneLangs.lockChoices), не
// открывается — окно встаёт на самом выборе. Номер остановки выбора, под которым закрыта остановка at (самый внешний закрытый), иначе -1.
// Нумерация — как у stopOrder (верхний список, потом ветки)
function shutStopOf(steps, at, actors = []) {
    let count = 0;
    let found = -1;
    const level = (list, shut) => {
        const forks = [];
        for (const x of Array.isArray(list) ? list : []) {
            // Реплика без текста после кодов плееру не отдаётся и номера не занимает (как в stopOfLine)
            if (x.k === 'say' && !speech(x.l, x.n || '', x.v, x.a ? Object.assign([...(actors || [])], x.a) : actors || []).text) continue;
            if (x.k === 'say' || x.k === 'choice') { if (count === at) found = shut; count++; }
            if (branchesOf(x)) forks.push([x, count - 1]);
        }
        for (const [x, no] of forks) x.b.forEach((v, k) => { if (Array.isArray(v)) level(v, shut >= 0 ? shut : Array.isArray(x.lk) && x.lk.includes(k) ? no : -1); });
    };
    level(steps, -1);
    return found;
}
// Главный путь без веток (для проверок): без меток opt и join, у выбора — без номера, веток, замков и маршрутов
const plainChoice = ({ c, b, lk, routes, alts, skip, g, ...rest }) => rest;
function stripBranches(steps) {
    return (Array.isArray(steps) ? steps : []).filter((x) => !MARK.has(x.k)).map((x) => (x.k === 'choice' ? plainChoice(x) : x));
}

// Spine в сценах (см. analyze): ответ { scripts: Map(группа → сценарий без интерфейсных наборов), scenes: [...] }. Ничего
// не меняет на месте: исключение — и сценарии групп остаются прежними (analyze сам убирает из них шаги spine)
function spineBlock(runs, groups, ces, ctx, spine, isCg) {
    const grouped = new Set(groups.map((g) => g.id));
    // События только со Spine (spine.sources: без картинок, в runs их нет): разбираем отдельно, в счёт картинок не идут
    const extra = [];
    for (const s of spine.sources || []) { try { extra.push({ s, r: runList(s.list, ces, ctx) }); } catch (e) { noteBroken(e, 'Spine'); /* событие не разобрали */ } }
    const all = [...runs, ...extra];
    const setsOf = (sc) => new Set(sc.filter((x) => isRig(x) && x.s).map((x) => x.s));
    // Набор, который события показывают «чужим» общим событием почти всегда (полоска «желание разблокировано», боевая кукла
    // героини), — интерфейс: из сценариев его убираем. Считаем по сосредоточенным событиям (до SPINE_SETS наборов): комната
    // воспоминаний и «случайная ловушка» перебирают все сцены — не в счёт
    const models = new Set((ctx.l2d || []).map((m) => m.model));
    const used = new Map(), own = new Map();
    for (const { r } of all) {
        const sets = setsOf(r.scenario);
        if (!sets.size || sets.size > SPINE_SETS) continue;
        for (const set of sets) {
            used.set(set, (used.get(set) || 0) + 1);
            if (r.ownSpine && r.ownSpine.has(set)) own.set(set, (own.get(set) || 0) + 1);
        }
    }
    const shared = new Set([...used].filter(([set, n]) => (models.has(set) ? n >= L2D_REUSE : n >= SPINE_REUSE && (own.get(set) || 0) * 10 < n)).map(([set]) => set));
    // Шаги общих наборов вон, и off слоёв, которых так никто и не показал. Маршруты веток выбора — так же, каждый целиком
    const keep = (steps) => {
        const out = steps.filter((x) => !(isRig(x) && x.s && shared.has(x.s)));
        const shown = new Set(out.filter((x) => isRig(x) && !x.off).map((x) => x.id));
        return out.filter((x) => !(isRig(x) && x.off && !shown.has(x.id))).map((x) => (x.k === 'choice' && x.routes ? { ...x, routes: x.routes.map((r) => ({ ...r, script: keep(r.script) })) } : x));
    };
    const scripts = new Map();
    for (const g of groups) if (g.script && rigIn(g.script)) scripts.set(g, keep(g.script));
    // Сцена альбома Spine — событие без группы: без CG, без вызова сцены, которой есть группа. Лучшее на набор: меньше наборов,
    // потом то, что набор создаёт само, потом больше реплик под ним, потом по порядку
    const best = new Map();
    const many = [];      // сцены альбомов Live2D: по нескольку на модель (у Spine — одна лучшая на набор), копии отсеивает галерея
    const looped = (x) => (x.k === 'snd' && ['bgm', 'bgs', 'vloop'].includes(x.kind)) || x.k === 'stop' || (x.k === 'fx' && (x.t === 'tint' || x.t === 'fade'));
    all.forEach(({ s, r }, i) => {
        if (grouped.has(s.id)) return;
        if ((s.list || []).some((c) => c && c.code === 117 && grouped.has(`ce${c.parameters?.[0]}`))) return;
        if (r.frames.some((f) => !f.alt && f.pics.some((p) => isCg(p.name)))) return;
        const all0 = keep(r.scenario.filter((x) => x.k !== 'pics'));
        const from = all0.findIndex((x) => isRig(x) && x.s);
        if (from < 0) return;
        // Конец — когда последний слой убран и больше не появится: дальше (награда, переход) — не сцена, кроме «остановить»
        let to = all0.length;
        const alive = new Set();
        let lastOn = -1;
        all0.forEach((x, j) => { if (isRig(x)) { if (x.off) alive.delete(x.id); else { alive.add(x.id); lastOn = j; } } });
        if (!alive.size) { for (let j = all0.length - 1; j > lastOn; j--) if (isRig(all0[j]) && all0[j].off) { to = j + 1; break; } }
        // До первого скелета остаются только то, что играет по кругу (музыка, фон, голос), остановки, тон и затемнения
        const steps = all0.filter((x, j) => (j >= from && j < to) || ((j < from || j >= to) && looped(x) && (j < from || x.k === 'stop')));
        const sets = [...setsOf(steps)];
        if (!sets.length || sets.length > SPINE_SETS) return;
        const home = steps.find((x) => isRig(x) && x.s).s;
        const on = new Map();
        let under = 0;
        for (const x of steps) {
            if (isRig(x)) { if (x.off) on.delete(x.id); else on.set(x.id, x.s); }
            else if (x.k === 'say' && [...on.values()].includes(home)) under++;
        }
        if (under < SPINE_SAYS) return;
        const mine = !!(r.ownSpine && r.ownSpine.has(home));
        const cand = { set: home, id: s.id, title: sceneTitle(s, i), sets: sets.length, mine, under, script: steps };
        // Сцена модели Live2D: отпечаток движений (копии в комнате воспоминаний — те же модели и движения, текст другой)
        if (models.has(home)) {
            const sig = JSON.stringify(steps.filter((x) => x.k === 'l2d' && !x.off).map((x) => [x.s, x.a, x.loop]));
            many.push({ ...cand, at: i, sig, says: steps.filter((x) => x.k === 'say').length, named: !NO_NAME.test(cleanLine(s.name)) });
            return;
        }
        const was = best.get(home);
        if (!was || cand.sets < was.sets || (cand.sets === was.sets && ((cand.mine && !was.mine) || (cand.mine === was.mine && cand.under > was.under)))) best.set(home, cand);
    });
    return { scripts, scenes: [...best.values()], l2d: many };
}

// --- Где стоит игрок, когда сцена начинается (камера для пола из карты). Сцена, что сама переносит игрока (201), место знает
// из прогона; здесь — начальное место источника. scanList — короткая выжимка списка команд без веток (сборка делает её при
// чтении карт и не держит сами списки): переносы, вызовы общих событий с местом на момент вызова, что список включает и куда
// ставит события. ceBySwitch — переключатель → общие события «автозапуск/параллельно» с ним (121 их запускает)
const SCRIPT_CE = /reserveCommonEvent\s*\(\s*(\d+)\s*\)/g;
function scanList(list, ownEv = 0, ceBySwitch = null) {
    const out = { trans: [], calls: [], swOn: new Set(), vars: new Set(), selfOn: new Set(), reloc: [] };
    let at = null;               // место после переноса в этом же списке: { map, x, y } или 'var' (номер в переменной — не знаем)
    const call = (ce) => { if (Number(ce) > 0) out.calls.push({ ce: Number(ce), at }); };
    for (const c of Array.isArray(list) ? list : []) {
        if (!c) continue;
        const p = c.parameters || [];
        switch (c.code) {
            case 201: if (p[0] === 0 && Number(p[1]) > 0) { at = { map: Number(p[1]), x: Number(p[2]), y: Number(p[3]) }; out.trans.push(at); } else at = 'var'; break;
            case 203: if (p[0] === -1 && p[1] === 0) { if (at && at !== 'var') at = { ...at, x: Number(p[2]), y: Number(p[3]) }; } else if (p[0] >= 0 && p[1] === 0) out.reloc.push([p[0] === 0 ? ownEv : Number(p[0]), Number(p[2]), Number(p[3])]); break;
            case 117: call(p[0]); break;
            case 121: if (p[2] === 0) for (let k = p[0]; k <= p[1] && k - p[0] < 1000; k++) { out.swOn.add(k); for (const ce of (ceBySwitch && ceBySwitch.get(k)) || []) call(ce); } break;
            case 122: for (let k = p[0]; k <= p[1] && k - p[0] < 1000; k++) out.vars.add(k); break;
            case 123: if (p[1] === 0) out.selfOn.add(p[0]); break;
            case 355: case 655: for (const m of String(p[0] ?? '').matchAll(SCRIPT_CE)) call(m[1]); break;
            default: break;
        }
    }
    return out;
}

// Комната воспоминаний: имя карты или карта, чьи события зовут столько разных общих событий со сценами (меню повтора). Её место —
// не место сцены: в игре сцену смотрят там, где она случилась. Галерея CG («GALLERY» — стена с портретами), «Reminiscence room»,
// «Вспоминания» — то же самое. Тестовая карта («テストマップ» — сплошной зелёный пол) — тоже не место сцены
const REPLAY_ROOM = /回想|recollection|reminiscen|replay|flashback|memor(?:y|ies)|思い出|kaisou|gallery|ギャラリー|воспомин|вспомин|галере|erinnerung/i;
// Тестовая карта по имени: как TEST_MAP, но «test» — отдельным словом («Contest Hall» — не она)
const TEST_ROOM = /(?:^|[^a-z])test|テスト|测试|測試|debug|デバッグ|调试/i;
const REPLAY_CES = 8;
// Карты-копии одной комнаты (день и ночь, копия для повтора): той же величины и с такой долей одинаковых клеток
const SAME_ROOM = 0.9;
const HOW_RANK = { A: 0, 'A-': 1, B1: 2, B2: 3 };
const BATTLE_AT = Object.freeze({ battle: true });
const PLACE_C = Object.freeze({ how: 'C' });
// Места источников: s.at = { map, x, y, how } (how — FLOOR_HOW, без x и y — клетки не знаем: такой карте пол дадим, только если
// она не больше экрана), { battle: true } или { how: 'C' }; не знаем ничего — s.at не ставим. world (сборка, gallery.js readSources):
// maps — номер → { name, w, h, cells (клетки для сравнения комнат), events: номер → { x, y, pages: [{ trigger, cond, image, scan }] } },
// ces — номер → { trigger, sw, scan }, troops — [scan], start — { map, x, y } (старт игры), dbCe — общее событие → Set(когда
// навык или предмет его зовёт: 1 — бой), sceneCes — общие события со сценами. Правила по порядку (страница карты):
// (1) кнопка или касание (0–2) — клетка события (или куда его ставит 203 той же карты); событие без картинки в (0,0) — не место
// игрока; (2) автозапуск или параллельная страница, чьё условие включает страница по кнопке той же карты, — у того события;
// (3) автозапуск, чьё условие ставит список, который и переносит игрока на эту карту, — точка переноса; (4) входы на карту
// (переносы 201 и старт): один — B1, несколько — самый частый, B2. Общее событие — места тех, кто его зовёт (через цепочки),
// без комнат воспоминаний и мест за краем карты; одна комната (копии — одна) — её лучшее место, разные комнаты — C
function placeSources(sources, world) {
    const maps = world.maps || new Map();
    const ces = world.ces || new Map();
    const count = (m, k) => m.set(k, (m.get(k) || 0) + 1);
    const top = (m) => [...m].sort((a, b) => b[1] - a[1])[0];
    // Все выжимки с тем, откуда они
    const scans = [];
    for (const [mid, m] of maps) for (const [eid, ev] of m.events) ev.pages.forEach((pg, pi) => scans.push({ kind: 'map', map: mid, ev: eid, page: pi, scan: pg.scan }));
    for (const [id, ce] of ces) scans.push({ kind: 'ce', ce: id, scan: ce.scan });
    for (const scan of world.troops || []) scans.push({ kind: 'troop', scan });
    // Входы на карту: «x,y» → сколько переносов
    const entries = new Map();
    const entry = (t) => { if (!(Number(t.map) > 0) || !Number.isFinite(t.x) || !Number.isFinite(t.y)) return; if (!entries.has(t.map)) entries.set(t.map, new Map()); count(entries.get(t.map), `${t.x},${t.y}`); };
    for (const { scan } of scans) for (const t of scan.trans) entry(t);
    if (world.start) entry(world.start);
    // Кто ставит переключатель и переменную (правило 3)
    const swBy = new Map();
    const varBy = new Map();
    for (const { scan } of scans) {
        for (const k of scan.swOn) (swBy.get(k) || swBy.set(k, []).get(k)).push(scan);
        for (const k of scan.vars) (varBy.get(k) || varBy.set(k, []).get(k)).push(scan);
    }
    // Комнаты воспоминаний
    const memo = new Map();
    const replay = (mid) => {
        if (memo.has(mid)) return memo.get(mid);
        const m = maps.get(mid);
        let yes = !!m && (REPLAY_ROOM.test(m.name || '') || TEST_ROOM.test(m.name || ''));
        if (m && !yes) {
            const called = new Set();
            for (const ev of m.events.values()) for (const pg of ev.pages) for (const c of pg.scan.calls) if (world.sceneCes && world.sceneCes.has(c.ce)) called.add(c.ce);
            yes = called.size >= REPLAY_CES;
        }
        memo.set(mid, yes);
        return yes;
    };
    const inside = (x) => { const m = maps.get(x.map); return !!m && (!Number.isFinite(x.x) || (x.x >= 0 && x.y >= 0 && x.x < m.w && x.y < m.h)); };
    const cell = (k) => k.split(',').map(Number);
    const fromEntries = (mid) => {
        const e = entries.get(mid);
        if (!e || !e.size) return { map: mid, how: null };
        const [x, y] = cell(top(e)[0]);
        return { map: mid, x, y, how: e.size === 1 ? 'B1' : 'B2' };
    };
    const pageMemo = new Map();
    const pagePlace = (mid, eid, pi) => {
        const key = `${mid}/${eid}/${pi}`;
        if (pageMemo.has(key)) return pageMemo.get(key);
        let out = null;
        const m = maps.get(mid);
        const ev = m && m.events.get(eid);
        const pg = ev && ev.pages[pi];
        if (m && !replay(mid)) {
            out = fromEntries(mid);
            if (pg && pg.trigger <= 2 && !(ev.x === 0 && ev.y === 0 && !pg.image)) {
                // Событие ставит на место автозапуск или параллельная страница той же карты (203)
                const moved = new Map();
                for (const e of m.events.values()) for (const q of e.pages) if (q.trigger >= 3) for (const [to, x, y] of q.scan.reloc) if (to === eid) count(moved, `${x},${y}`);
                const [x, y] = moved.size ? cell(top(moved)[0]) : [ev.x, ev.y];
                out = { map: mid, x, y, how: 'A-' };
            } else if (pg && pg.trigger >= 3) {
                const c = pg.cond || {};
                const sws = [c.switch1Valid ? c.switch1Id : null, c.switch2Valid ? c.switch2Id : null].filter((v) => v !== null);
                const pos = new Map();
                for (const [id2, e] of m.events) {
                    for (const q of e.pages) {
                        if (q.trigger > 2) continue;
                        if ((c.selfSwitchValid && id2 === eid && q.scan.selfOn.has(c.selfSwitchCh)) || sws.some((k) => q.scan.swOn.has(k))) count(pos, `${e.x},${e.y}`);
                    }
                }
                if (pos.size) { const [x, y] = cell(top(pos)[0]); out = { map: mid, x, y, how: 'A-' }; } else {
                    const dest = new Map();
                    const lists = new Set([...sws.flatMap((k) => swBy.get(k) || []), ...(c.variableValid ? varBy.get(c.variableId) || [] : [])]);
                    for (const scan of lists) { const t = scan.trans.filter((x) => x.map === mid).pop(); if (t) count(dest, `${t.x},${t.y}`); }
                    if (dest.size) { const [x, y] = cell(top(dest)[0]); out = { map: mid, x, y, how: 'A' }; }
                }
            }
        }
        pageMemo.set(key, out);
        return out;
    };
    // Вызовы общих событий: кто зовёт и с каким местом на момент вызова
    const callers = new Map();
    for (const x of scans) for (const c of x.scan.calls) (callers.get(c.ce) || callers.set(c.ce, []).get(c.ce)).push({ from: x, at: c.at });
    // Комнаты: копии одной карты (≥ SAME_ROOM одинаковых клеток) — одна
    const sameRoom = (a, b) => {
        if (a === b) return true;
        const p = maps.get(a), q = maps.get(b);
        if (!p || !q || p.w !== q.w || p.h !== q.h || !p.cells || !q.cells || p.cells.length !== q.cells.length) return false;
        let same = 0;
        for (let i = 0; i < p.cells.length; i++) if (p.cells[i] === q.cells[i]) same++;
        return same >= SAME_ROOM * p.cells.length;
    };
    const merge = (list) => {
        const known = list.filter(Boolean);
        if (!known.length) return null;
        if (known.some((x) => x.how === 'C')) return PLACE_C;
        const battle = known.some((x) => x.battle);
        const spots = known.filter((x) => !x.battle && x.map != null && !replay(x.map) && inside(x));
        if (battle) return spots.length ? PLACE_C : BATTLE_AT;
        if (!spots.length) return null;
        const rooms = [];
        // Комнат больше одной — итог всегда C: дальше не группируем (sameRoom сравнивает до сотен тысяч клеток на пару)
        for (const x of spots) {
            const r = rooms.find((g) => sameRoom(g[0].map, x.map));
            if (r) r.push(x); else rooms.push([x]);
            if (rooms.length > 1) return PLACE_C;
        }
        const often = new Map();
        for (const x of spots) count(often, x.map);
        const rank = (x) => HOW_RANK[x.how] ?? 9;
        return spots.reduce((b, x) => (rank(x) < rank(b) || (rank(x) === rank(b) && often.get(x.map) > often.get(b.map)) ? x : b));
    };
    const ceMemo = new Map();
    const cePlace = (id, seen = new Set()) => {
        if (ceMemo.has(id)) return ceMemo.get(id);
        if (seen.has(id)) return null;
        seen.add(id);
        const list = [];
        for (const { from, at } of callers.get(id) || []) {
            if (at === 'var') list.push(null);
            else if (at) list.push({ map: at.map, x: at.x, y: at.y, how: 'A' });
            else if (from.kind === 'map') list.push(pagePlace(from.map, from.ev, from.page));
            else if (from.kind === 'troop') list.push(BATTLE_AT);
            else if (from.kind === 'ce' && from.ce !== id) list.push(cePlace(from.ce, seen));
        }
        for (const occ of (world.dbCe && world.dbCe.get(id)) || []) list.push(occ === 1 ? BATTLE_AT : null);
        const out = merge(list);
        seen.delete(id);
        // Запоминаем и ответ внутри цепочки: иначе веер общих событий, что зовут друг друга, считался бы заново на каждом пути.
        // Ответ узла в петле CE→CE без звена петли — неполный, но петли редки, а место от них не теряется (звено — то же место)
        ceMemo.set(id, out);
        return out;
    };
    for (const s of sources) {
        const id = String(s.id || '');
        let m;
        let at = null;
        if ((m = /^m(\d+)e(\d+)p(\d+)$/.exec(id))) at = pagePlace(Number(m[1]), Number(m[2]), Number(m[3]));
        else if ((m = /^ce(\d+)$/.exec(id))) at = cePlace(Number(m[1]));
        if (at) s.at = at;
    }
    // Комнаты воспоминаний и тестовые карты по имени — пола на них нет и тогда, когда сцена сама переносит туда игрока (201:
    // книга воспоминаний CE «記憶の書» ставит его на карту-туманность и там крутит сцену): сборка их не рисует (floorMaker). Карту,
    // чьи события зовут много сцен, — нет: это бывает и главная карта игры (Island Panorama в одной из игр), где сцены и идут
    world.noFloor = new Set([...maps].filter(([, m]) => REPLAY_ROOM.test(m.name || '') || TEST_ROOM.test(m.name || '')).map(([mid]) => mid));
    return sources;
}

// sources — [{ id, name, where, list, ... }]; picKind(name) — раздел картинки из оглавления галереи ('cg', 'layer',
// 'backdrop', 'portrait', 'other', null — файла нет); names — имена всех картинок (для имён с переменной и кадров
// плагина). Ответ:
//   groups — события, что показывают две картинки и больше и среди них есть CG: { id, title, names, finished }
//            (finished — готовые картинки по порядку, без кадров анимаций; в конце — CG, которые событие только называет);
//   clips  — анимации из событий: { id, title, finished, wait } (wait — средняя пауза кадра), повторы одной и той
//            же анимации (другая страница события, та же сцена в комнате воспоминаний) — один раз;
//   В группе ещё script — сценарий для плеера (scriptOf), если в сцене есть реплики или звук. audioOf(вид, имя) →
//            { rel, voice } или null — звук игры по имени из события.
//   shown  — имена всех картинок, которые показывают или называют события (для остальных о раскадровке судим по
//            именам файлов)
// Общее событие, что зовут по формуле «K + $gameVariables.value(V)» («$gameTemp.reserveCommonEvent(40 + value(2))»): чем
// бывает V, игра пишет в неё константами («Переменная» с числом). Событие K+n в одиночку (как свой источник) начинает с V=n,
// как и когда его зовут по формуле: иначе «ролик\v[2]» совпал бы со всеми и первое же событие забрало бы ролики остальных.
// Результат: номер события → [[V, n]]. Переменную, которой событие номер (K+n) дали бы два разных V, не привязываем
const DISPATCH = /reserveCommonEvent\s*\(\s*(?:([A-Za-z_$][\w$]*)|(\d+)\s*\+\s*\$gameVariables\s*\.\s*value\s*\(\s*(\d+)\s*\)|\$gameVariables\s*\.\s*value\s*\(\s*(\d+)\s*\)\s*\+\s*(\d+))\s*\)/;
function dispatchBinds(sources, ces) {
    const forms = [];
    const lists = [...(Array.isArray(ces) ? ces : []).map((c) => c && c.list), ...sources.map((x) => x.list)];
    for (const list of lists) {
        for (let i = 0; Array.isArray(list) && i < list.length; i++) {
            if (!list[i] || list[i].code !== 355) continue;
            let src = String(list[i].parameters?.[0] ?? '');
            while (list[i + 1] && list[i + 1].code === 655) src += `\n${list[++i].parameters?.[0] ?? ''}`;
            const m = DISPATCH.exec(src);
            if (!m) continue;
            // Формула — в самом вызове или в локальной переменной скрипта, что в него подставлена
            let f = m;
            if (m[1]) {
                const def = new RegExp(`(?:(?:var|let|const)\\s+)?${m[1].replace(/\$/g, '\\$')}\\s*=\\s*([^;\\n]+)`).exec(src);
                f = def && DISPATCH.exec(`reserveCommonEvent(${def[1].trim()})`);
                if (!f || f[1]) continue;
            }
            forms.push(f[2] !== undefined ? { k: Number(f[2]), v: Number(f[3]) } : { k: Number(f[5]), v: Number(f[4]) });
        }
    }
    if (!forms.length) return new Map();
    const vals = new Map();
    const scan = (list) => {
        for (const x of list || []) {
            if (!x || x.code !== 122 || x.parameters?.[2] !== 0 || x.parameters?.[3] !== 0 || typeof x.parameters[4] !== 'number') continue;
            for (let v = x.parameters[0]; v <= x.parameters[1]; v++) { if (!vals.has(v)) vals.set(v, new Set()); vals.get(v).add(x.parameters[4]); }
        }
    };
    for (const l of lists) scan(l);
    const out = new Map();
    const bad = new Set();
    for (const { k, v } of forms) {
        for (const n of vals.get(v) || []) {
            const id = k + n;
            if (!Array.isArray(ces) || !ces[id] || !Array.isArray(ces[id].list)) continue;
            if (out.has(id) && (out.get(id)[0] !== v || out.get(id)[1] !== n)) bad.add(id);
            else out.set(id, [v, n]);
        }
    }
    for (const id of bad) out.delete(id);
    return new Map([...out].map(([id, b]) => [id, [b]]));
}

// Вызов сцены по веткам «Если»: заголовки блоков вокруг команды (от ближнего к внешнему) — коды 111 и 411. Выбор (402/403),
// цикл (112) и бой — другое: меню комнаты воспоминаний решают свои правила (копии, ветки выбора)
const IF_HEADS = new Set([111, 411]);
const DISPATCH_DEPTH = MAX_DEPTH - 1;    // диспетчеров друг в друге, сквозь которые идём к сценам: сцена — в ярусе, который ещё открывает прогон
// Номер заголовка ближайшего блока вокруг команды i (ветка «Если», «Иначе», выбор) или -1: команда идёт всегда
function armOf(list, i) {
    const cur = (list[i] && list[i].indent) || 0;
    for (let j = i - 1; j >= 0 && cur > 0; j--) if (list[j] && (list[j].indent || 0) < cur) return j;
    return -1;
}
function branchChain(list, i) {
    const out = [];
    let cur = (list[i] && list[i].indent) || 0;
    for (let j = i - 1; j >= 0 && cur > 0; j--) {
        const c = list[j];
        if (c && (c.indent || 0) < cur) { out.push(c.code); cur = c.indent || 0; }
    }
    return out;
}

function analyze(sources, ces, picKind, isPartial = () => false, names = null, movieNames = null, isFlat = () => false, audioOf = null, opts = {}) {
    // video — { movieManager, keepEnd, videoRel(имя в movies/) → файл, outerRel(путь) → файл }, см. gallery.js videoFlags
    // cache — второй проход той же сборки (замер фигур под полом, см. figAsk ниже): прогоны событий, ctx (имена из кода игры он копит
    // по ходу прогонов) и ветки выбора — из первого, заново считается только то, что зависит от видов картинок
    const cache = opts.cache || null;
    const ctx = cache && cache.ctx !== undefined ? cache.ctx : names ? { names, has: ((set) => (n) => set.has(n))(new Set(names)), partial: isPartial, movies: movieNames, movieSet: new Set(movieNames || []), audio: audioOf, texts: opts.texts || {}, paFirst: !!opts.paFirst, ...(opts.shake ? { shake: opts.shake } : {}), ...(opts.paCells ? { paCells: opts.paCells } : {}), ...(opts.solid ? { solid: opts.solid } : {}), kind: picKind, boxOf: opts.boxOf, spines: opts.spine?.sets || [], l2d: opts.spine?.l2d || [], ...(opts.video || {}), ...(opts.codeCg ? { codeCg: opts.codeCg, codeNames: new Set() } : {}), ...(opts.soundIds ? { soundIds: opts.soundIds } : {}), ...(opts.mapVoice ? { mapVoice: opts.mapVoice } : {}), ...(opts.soundMiss ? { soundMiss: opts.soundMiss } : {}) } : null;
    // Drill_up: последовательности кадров и картинки диалога (drillFrames.sceneData) — командам «>图片动画序列» и «>简易对话图»
    if (ctx && opts.drill) ctx.drill = opts.drill;
    const pars = opts.pars || null;
    // Копии сцен на тестовых картах — после настоящих: картинки достаются настоящим событиям
    sources = [...sources.filter((x) => !TEST_MAP.test(x.where || '')), ...sources.filter((x) => TEST_MAP.test(x.where || ''))];
    const runs = [];
    // Источники только с роликами (vonly: PKD_VPlayer, «Показать видео») и разборы, где кроме роликов ничего нет, — отдельно:
    // в runs их нет, и номера, имена, «общие» картинки, группы и клипы — как раньше
    const vruns = [];
    const hasVid = (r) => r.scenario.some((x) => x.k === 'vid' && x.v.length);
    // Ветки выбора: у событий игры (карта, общее событие, бой — не файлы сценария) первый прогон с метками (where). Он же —
    // кадры, альбомы и всё остальное; r.scenario — без меток и номеров выбора, как раньше, r.routed — с ними (для групп)
    const ceOf = new Map();
    (Array.isArray(ces) ? ces : []).forEach((ce, k) => { if (ce && Array.isArray(ce.list)) ceOf.set(ce.list, `ce${k}`); });
    const binds = dispatchBinds(sources, ces);
    const envOf = (s) => {
        const bound = /^ce(\d+)$/.exec(String(s.id || ''));
        const init = bound && binds.get(Number(bound[1]));
        const base = pars ? { pars, map: s.map ?? null, ev: s.ev ?? null, self: s.id, battle: /^t\d/.test(s.id) || !!s.battle } : null;
        // Где стоит игрок, когда сцена начинается (камера для пола из карты): место от сборки (placeSources); отряд и общее событие
        // только для боя — бой
        const at = s.at || (/^t\d/.test(String(s.id || '')) || s.battle ? { battle: true } : null);
        return !s.adv && !s.vonly && /^(?:m\d+e\d+p\d+|ce\d+|t\d+p\d+)$/.test(String(s.id || '')) ? { ...(base || {}), where: String(s.id), ceOf, ...(init ? { init: { vars: init, sw: [] } } : {}), ...(at ? { at } : {}), ...(s.lead ? { lead: s.lead } : {}) } : base;
    };
    if (cache && cache.runs) { runs.push(...cache.runs); vruns.push(...cache.vruns); } else {
        for (const s of sources) {
            let r;
            // Событие, которое не разобрали (скрипт со скобками в тысячу уровней), — без него, остальные сцены целы
            try { r = runList(s.list, ces, ctx, envOf(s)); } catch (e) { noteBroken(e, 'страница'); continue; }
            if (r.choiceAt) { r.routed = r.scenario; r.scenario = stripBranches(r.routed); }
            if (!s.vonly && (r.frames.length || r.mentions.length || r.movies.size || r.blank)) runs.push({ s, r });
            else if (hasVid(r)) vruns.push({ s, r });
        }
        if (cache) Object.assign(cache, { ctx, runs: [...runs], vruns: [...vruns] });
    }
    // Ролики, которые события крутят по кругу (MoviePicture «loop»): это анимации сцены, хоть и со звуком и длинные;
    // loops — по событиям, чтобы встали в альбом своей сцены
    const loops = new Map();
    // Ролик получает событие, которое назвало его точно (имя целиком или с известной переменной); события с неизвестной
    // переменной («ase\v[2]» берёт все ase1…ase9) делят только то, что осталось без точного хозяина, — иначе первая из
    // десятка общих обработчиков забрала бы все ролики, а остальным не досталось бы ничего
    const exactOwner = new Map();
    const wildOwner = new Map();
    for (const { s, r } of runs) for (const [n, loop] of r.movies) if (loop && !r.wildMovies.has(n) && !exactOwner.has(n)) exactOwner.set(n, s.id);
    for (const { s, r } of runs) for (const [n, loop] of r.movies) if (loop && r.wildMovies.has(n) && !exactOwner.has(n) && !wildOwner.has(n)) wildOwner.set(n, s.id);
    runs.forEach(({ s, r }, i) => {
        const mine = [...r.movies].filter(([n, loop]) => loop && (r.wildMovies.has(n) ? wildOwner : exactOwner).get(n) === s.id).map(([n]) => n);
        if (mine.length) loops.set(s.id, { id: s.id, title: sceneTitle(s, i), names: mine });
    });
    // В скольких сценах встречается каждая картинка: по главным веткам (меню выбора сцены перебирает в ветках все
    // сцены — их картинки от этого не «общие»); по всем веткам — только если уж очень часто
    const uses = new Map();
    const usesAll = new Map();
    const namesOf = (r) => new Set([...r.frames.flatMap((f) => f.pics.map((p) => p.name)), ...r.mentions]);
    // Сцены из файлов сценария (galleryAdv: adv) — после событий и только для картинок, которых события не показывают:
    // иначе файл повтора, сводка и плохая концовка с той же CG сделали бы её «общей» и увели из альбома события
    // Картинка, которую событие только готовит (показ с непрозрачностью 0 и ни одного «Переместить» до видимой: предзагрузка всех
    // кадров сцены в соседнем событии, копия в комнате воспоминаний, что лишь переносит на карту сцены), — не показ в счёт сцен.
    // Иначе CG сцены, чьи кадры заранее грузят два-три события, становилась «общей» и сцена пропадала (CC-0…7 у Briar Gate)
    const seenIn = (r) => {
        if (!r.lit) return () => true;
        const on = new Set(r.lit);
        const off = new Set();
        for (const f of r.frames) for (const p of f.pics) (Number(p.op ?? 255) > 0 ? on : off).add(p.name);
        // Событие, где видна хоть одна CG или слой, — показ сцены, а не предзагрузка: концовка ставит все кадры невидимыми и
        // проявляет по очереди, а копия концовки часть так и не проявляет (Moon Witch) — это та же сцена, счёт прежний
        if ([...on].some((n) => ['cg', 'layer'].includes(picKind(n)))) return () => true;
        for (const n of r.mentions) on.add(n);
        return (n) => !off.has(n) || on.has(n);
    };
    // anyNames — все имена, что события показывают или называют, видимые или нет: по ним, как и раньше, решают раскадровку (shown)
    // и что оставить сценам из файлов сценария (byEvents)
    const anyNames = new Set();
    const count = (r, skip) => {
        const seen = seenIn(r);
        for (const n of new Set([...r.frames.filter((f) => !f.alt).flatMap((f) => f.pics.map((p) => p.name)), ...r.mentions])) if (!skip.has(n) && seen(n)) uses.set(n, (uses.get(n) || 0) + 1);
        for (const n of namesOf(r)) if (!skip.has(n)) { anyNames.add(n); if (seen(n)) usesAll.set(n, (usesAll.get(n) || 0) + 1); }
    };
    const none = new Set();
    // Общее событие, что показывает сцену, зовут из нескольких мест (меню, комната воспоминаний, каждая карта): картинка от
    // этого не «общая». Считаем её один раз — на самом событии («ce<номер>»), а те, кто его зовёт, — гости того же альбома.
    // Зовут из CE_CALLERS мест и больше — это уже вспомогательное событие («показать портрет»), счёт прежний
    const ceNames = new Map();
    for (const { s, r } of runs) if (/^ce\d+$/.test(s.id)) ceNames.set(Number(s.id.slice(2)), namesOf(r));
    const callers = new Map();
    // 117 и «$gameTemp.reserveCommonEvent(12)» с номером в самом вызове (по формуле — только на ходу, в runList)
    const callIds = (c) => (c.code === 117 ? [Number(c.parameters?.[0])] : c.code === 355 || c.code === 655 ? [...String(c.parameters?.[0] ?? '').matchAll(/reserveCommonEvent\s*\(\s*(\d+)\s*\)/g)].map((m) => Number(m[1])) : []);
    // Вызовы сцен — прямые и сквозь общие события, что сами картинок не показывают (диспетчер «统一入口»: одни «Если … Вызвать
    // общее событие»). Ответ — сцена → { cond: дошли только по веткам «Если», other: по пути был выбор, цикл или бой, from — кто
    // зовёт сцену напрямую: сама страница или диспетчер, arms — ветки вызова }. Сквозь диспетчеров — не глубже, чем прогон
    // (runList) открывает общие события (MAX_DEPTH): сцену в четвёртом ярусе прогон страницы не видит
    const reachMemo = new Map();
    const reachOf = (s) => {
        if (reachMemo.has(s)) return reachMemo.get(s);
        const reach = new Map();
        const seen = new Set();
        // arm — ветка, в которой идёт вызов (заголовок ближайшего блока; '' — вызов без условия): сцены из разных веток игра
        // не покажет подряд
        const walk = (list, cond, other, depth, from, arm) => {
            (list || []).forEach((c, i) => {
                const ids = c ? callIds(c) : [];
                if (!ids.length) return;
                const chain = branchChain(list, i);
                const cnd = cond || chain.some((x) => IF_HEADS.has(x));
                const oth = other || chain.some((x) => !IF_HEADS.has(x));
                const at = armOf(list, i);
                const here = at >= 0 ? `${from}:${at}` : arm;
                for (const id of ids) {
                    if (ceNames.has(id)) {
                        if (`ce${id}` === s.id) continue;
                        const was = reach.get(id);
                        reach.set(id, was ? { cond: was.cond && cnd, other: was.other || oth, from: was.from.add(from), arms: was.arms.add(here) } : { cond: cnd, other: oth, from: new Set([from]), arms: new Set([here]) });
                    } else if (depth < DISPATCH_DEPTH && !seen.has(id) && Array.isArray(ces) && ces[id] && Array.isArray(ces[id].list)) {
                        seen.add(id);
                        walk(ces[id].list, cnd, oth, depth + 1, `ce${id}`, here);
                    }
                }
            });
        };
        walk(s.list, false, false, 0, s.id, '');
        reachMemo.set(s, reach);
        return reach;
    };
    // Мест, откуда зовут сцену, — только прямые вызовы, как и раньше: роутер боя, что зовут четырнадцать страниц, иначе делал
    // «вспомогательными» все три сотни сцен за ним (SILVER VALE)
    for (const { s } of runs) if (!s.adv) for (const [id, x] of reachOf(s)) if (x.from.has(s.id)) callers.set(id, (callers.get(id) || 0) + 1);
    // Посредник — страница, что сама ничего не показывает и сцены зовёт только через диспетчера, каждую по ветке «Если»: всё, что
    // видно в её прогоне, — картинки вызванных сцен (своих CG и слоёв нет). Сквозь диспетчера картинки не считаем только у неё:
    // страница со своими командами, что зовёт ступени сцены через счётчик (段階1, 段階2… у cinder hearth), или кладёт свой фон под
    // сцену (Saltmarsh), считается, как раньше, — иначе кадры анимаций уходили в альбомы ступеней, а склейки теряли подложку
    const showsOwn = (s) => (s.list || []).some((c) => c && c.code === 231);
    const runOf = new Map(runs.map((x) => [x.s, x.r]));
    const relayMemo = new Map();
    const relay = (s) => {
        if (relayMemo.has(s)) return relayMemo.get(s);
        let ok = false;
        const reach = [...reachOf(s)];
        if (!s.adv && !showsOwn(s) && runOf.has(s) && reach.length >= 2 && reach.every(([, x]) => x.cond && !x.other && !x.from.has(s.id))) {
            const theirs = new Set(reach.flatMap(([id]) => [...ceNames.get(id)]));
            ok = ![...namesOf(runOf.get(s))].some((n) => !theirs.has(n) && ['cg', 'layer'].includes(picKind(n)));
        }
        relayMemo.set(s, ok);
        return ok;
    };
    const viaCe = (s) => {
        const via = new Set();
        for (const [id, x] of reachOf(s)) if ((x.from.has(s.id) || relay(s)) && (callers.get(id) || 0) < CE_CALLERS) for (const n of ceNames.get(id)) via.add(n);
        return via;
    };
    for (const { s, r } of runs) if (!s.adv) count(r, viaCe(s));
    const byEvents = new Set(anyNames);
    for (const { s, r } of runs) if (s.adv) count(r, byEvents);
    const shown = new Set(anyNames);
    const isCg = (name) => {
        // Картинки, что встали командами системы CG из кода игры: тело и лицо в пяти-тринадцати сценах — не общие, а те же позы
        if (ctx && ctx.codeNames && ctx.codeNames.has(name)) return !notCg(name) && ['cg', 'layer'].includes(picKind(name));
        if (notCg(name) || (uses.get(name) || 0) > CG_REUSE || (usesAll.get(name) || 0) > CG_REUSE * 3) return false;
        const k = picKind(name);
        return k === 'cg' || k === 'layer';
    };
    // fx, fy — во сколько раз файл больше экрана (CG 2560×1920 на экране 1280×960 — 2): такая картинка в 50 % закрывает экран
    const baseInfo = (n) => {
        const k = picKind(n);
        if (!k) return null;
        const sz = opts.screen && opts.sizeOf ? opts.sizeOf(n) : null;
        return { kind: k, uses: uses.get(n) || 0, partial: isPartial(n), flat: isFlat(n), ...(ctx && ctx.codeNames && ctx.codeNames.has(n) ? { code: true } : {}), ...(opts.framed && opts.framed(n) ? { framed: true } : {}), ...(opts.inset && opts.inset(n) ? { inset: true } : {}), ...(sz ? { fx: Math.max(1, sz.w / opts.screen.w), fy: Math.max(1, sz.h / opts.screen.h) } : {}) };
    };
    const info = (n) => baseInfo(n);
    // Пол из карты под прозрачной основой (composeFrames): камера кадра → { key, map } или null. Даёт сборка (gallery.js), карты
    // у неё уже открыты — ответ синхронный. Без него кадры прежние
    info.floorOf = opts.floorOf || null;
    // Фигура ли под полом: замер сборки (opts.figure: «ok» — да, null — замера нет); без сборки (тесты, вызов без замеров) — да
    info.figure = opts.figure || null;
    const figAsk = new Set();
    info.figAsk = figAsk;
    // Какая доля непрозрачной рамки рисунка попадает на экран при месте, которое ему задало событие (композиция режет остальное).
    // Нет размера файла — считаем, что всё на экране; нет рамки — рамка всего файла
    info.shown = (p) => {
        const sz = opts.screen && opts.sizeOf ? opts.sizeOf(p.name) : null;
        if (!sz || !sz.w || !sz.h) return 1;
        const b = (opts.figure && opts.figure.box && opts.figure.box(p.name)) || [0, 0, 1, 1];
        const W = sz.w * (Number(p.zx ?? 100) / 100), H = sz.h * (Number(p.zy ?? 100) / 100);
        const x0 = (Number(p.x) || 0) - (p.o ? W / 2 : 0), y0 = (Number(p.y) || 0) - (p.o ? H / 2 : 0);
        const xs = [x0 + b[0] * W, x0 + b[2] * W], ys = [y0 + b[1] * H, y0 + b[3] * H];
        const l = Math.min(...xs), r = Math.max(...xs), t = Math.min(...ys), d = Math.max(...ys);
        const area = (r - l) * (d - t);
        if (!(area > 0)) return 1;
        return (Math.max(0, Math.min(opts.screen.w, r) - Math.max(0, l)) * Math.max(0, Math.min(opts.screen.h, d) - Math.max(0, t))) / area;
    };
    // Пол либо у всех кадров одной камеры события, либо ни у одного (floorBans): кадры — по ссылке на снимок камеры
    info.banned = new WeakSet();
    if (info.floorOf) {
        for (const { r } of runs) {
            if (!r.frames.some((f) => f.cam && floorCam(f.cam))) continue;
            const bans = floorBans(r.frames, info);
            if (bans.length) for (const f of r.frames) if (f.cam && bans.includes(camKey(f.cam))) info.banned.add(f.cam);
        }
    }
    // Диспетчер: событие (страница, что зовёт диспетчера), которое по веткам «Если» выбирает одну из двух и больше сцен-общих событий,
    // а картинок само не показывает (ни одного «Показать картинку» в своих командах, и своих CG, слоёв нет и через другие вызовы).
    // Прогон идёт по всем веткам и склеил бы все эти сцены подряд в одну (154 реплики «沙影村南» у Thornfield): своей сцены, клипа и
    // гостя у него нет — сцены и так есть у каждого общего события. Событие, что в «иначе» крутит свои кадры (те же, что у
    // вызванных: «演出処理» у Juniper Hollow), — сцена, не диспетчер. И только если без него ничего не пропадёт: каждый его кадр (склейка)
    // есть у вызванных сцен, и своих реплик меньше LATE_LINES. Комната воспоминаний, что перед вызовом ставит переменные сцены
    // (днём и ночью, с костром и без), даёт склейки, каких у самого общего события нет: это сцена, как и раньше
    const dispatch = new Set();
    const ownItems = new Map();
    const itemsOf = (r) => {
        // Склейки CG и склейки-панели (стопки деталей: сцена из слоёв и портретов) — у сцены-панели CG-склеек нет вовсе
        if (!ownItems.has(r)) ownItems.set(r, new Set([false, true].flatMap((panel) => composeFrames(r.frames, info, panel).map((x) => `${panel ? 'p' : 'c'}${JSON.stringify(x.layers || x.name)}`))));
        return ownItems.get(r);
    };
    const linesOf = (r) => r.scenario.filter((x) => x.k === 'say').map((x) => (x.l || []).join('\n'));
    const runOfCe = new Map();
    for (const x of runs) if (/^ce\d+$/.test(x.s.id)) runOfCe.set(Number(x.s.id.slice(2)), x.r);
    for (const { s, r } of runs) {
        // Только посредник (выше): сцены — через общее событие-диспетчер, страница сама их не зовёт. Страница, что сама по «Если»
        // зовёт версии сцены (комната воспоминаний: «Если ответ = 1 … 2 …»), остаётся сценой, как раньше
        if (!relay(s)) continue;
        const reach = [...reachOf(s)];
        // Склеил ли прогон сцены из разных веток: реплики двух вызванных сцен, у которых нет общей ветки, идут в его главном пути.
        // Комната воспоминаний, где выбор (LL_GalgeChoiceWindow и «Если» по его ответу) прогон развёл на варианты, — одна сцена
        // Свои — реплики, которых у другой сцены нет: короткая версия той же сцены (пробная в комнате) не вторая сцена
        const mine = new Set(linesOf(r));
        const told = reach.filter(([id]) => runOfCe.has(id)).map(([id, x]) => ({ x, said: new Set(linesOf(runOfCe.get(id)).filter((l) => mine.has(l))) })).filter((t) => t.said.size >= 2);
        const own = (a, b) => [...a.said].filter((l) => !b.said.has(l)).length >= 2;
        const apart = (a, b) => !a.x.arms.has('') && !b.x.arms.has('') && ![...a.x.arms].some((y) => b.x.arms.has(y)) && own(a, b) && own(b, a);
        if (!told.some((a, k) => told.some((b, q) => q > k && apart(a, b)))) continue;
        const theirs = new Set(reach.flatMap(([id]) => (runOfCe.has(id) ? [...itemsOf(runOfCe.get(id))] : [])));
        if ([...itemsOf({ frames: r.frames.filter((f) => !f.alt) })].some((k) => !theirs.has(k))) continue;
        const said = new Set(reach.flatMap(([id]) => (runOfCe.has(id) ? linesOf(runOfCe.get(id)) : [])));
        if (linesOf(r).filter((l) => !said.has(l)).length >= LATE_LINES) continue;
        dispatch.add(s.id);
    }
    // Клипы анимаций: кадр — картинка сцены (CG или слой; та же анимация в комнате и в сюжете — не «портрет»)
    // Порядок показа клипа с повторами (seq — номера в finished) и паузы каждого показа в кадрах игры (delays): composeFrames
    // оставляет каждую картинку по разу, а петля «туда-обратно» и свой порядок PA_START … [3,2,3,2,1] — это повторы
    const itemKey = (x) => JSON.stringify([x.layers || x.name, x.floor ? x.floor.key : '']);
    const playOrder = (clip, finished) => {
        const at = new Map(finished.map((x, k) => [itemKey(x), k]));
        const seq = [];
        const delays = [];
        for (const f of clip) {
            const [it] = composeFrames([f], info);
            const k = it ? at.get(itemKey(it)) : undefined;
            if (k === undefined) continue;
            seq.push(k);
            delays.push(Math.max(1, Number(f.wait) || 1));
        }
        return seq.length >= 2 ? { seq, delays } : {};
    };
    // Мигание у смены двух картинок — по готовым кадрам: плотная картинка поверх закрывает нижнюю (поршень «P-3, а поверх
    // проявляется P-4» — две разные картинки), а значок поверх того же фона — нет (фон с ним и без него — мигание)
    const layerSet = (f) => { const [it] = composeFrames([f], info); return it ? new Set((it.layers || [it]).map((l) => `${l.name}#${l.cell ? l.cell.i : ''}`)) : null; };
    const blinkOf = (a, b) => {
        const x = layerSet(a);
        const y = layerSet(b);
        if (!x || !y) return true;
        return [...x].every((n) => y.has(n)) || [...y].every((n) => x.has(n));
    };
    // Затемнение или вспышка: картинка, что видна только в одном из двух кадров смены, заметно темнее или светлее той, что только
    // в другом (полутёмный кадр перехода и сама CG у Crimson Moor): переход, а не поршень. Яркость — замер сборки (info.figure.tone);
    // замера нет — просим его (figAsk), в этом проходе смена остаётся анимацией
    const fade = (clip) => {
        const tone = info.figure && info.figure.tone;
        if (!tone) return false;
        const vis = (f) => new Set(f.pics.filter((p) => Number(p.op ?? 255) > 0 && !p.cell).map((p) => p.name));
        const a = vis(clip[0]);
        const b = vis(clip[1]);
        const mean = (x, y) => {
            const own = [...x].filter((n) => !y.has(n));
            if (!own.length) return null;
            const t = own.map((n) => tone(n));
            for (const [k, v] of t.entries()) if (typeof v !== 'number') info.figAsk.add(String(own[k]).toLowerCase());
            return t.every((v) => typeof v === 'number') ? t.reduce((m, v) => m + v, 0) / t.length : null;
        };
        const ta = mean(a, b);
        const tb = mean(b, a);
        return ta !== null && tb !== null && Math.min(ta, tb) < SWAP_FADE * Math.max(ta, tb);
    };
    // Эффект поверх той же CG: меняются только листы-эффекты — прозрачный слой (не CG), рисунок во весь холст, и по замеру это не
    // фигура (помехи, дождь, дымка: тёмное, без перепадов). Под ними та же картинка (вступление Oakshade: OP_Past, поверх
    // Noise и Noise2 по очереди) — дрожь экрана, а не поршень. Часть тела, что ходит поверх CG, — рисунок не во весь холст, а тёмная
    // CG во весь экран — не слой: такие смены остаются. Замера нет — просим его (figAsk), в этом проходе смена остаётся анимацией
    const sheet = (n) => {
        if (picKind(n) !== 'layer') return false;
        const box = info.figure.box(n);
        if (!box) { info.figAsk.add(String(n).toLowerCase()); return false; }
        return box[0] <= 1 - SWAP_SHEET && box[1] <= 1 - SWAP_SHEET && box[2] >= SWAP_SHEET && box[3] >= SWAP_SHEET && info.figure(n) === 'junk';
    };
    const overlay = (clip) => {
        if (!info.figure || !info.figure.box) return false;
        const vis = (f) => new Set(f.pics.filter((p) => Number(p.op ?? 255) > 0 && !p.cell).map((p) => p.name));
        const a = vis(clip[0]);
        const b = vis(clip[1]);
        const own = [...[...a].filter((n) => !b.has(n)), ...[...b].filter((n) => !a.has(n))];
        // Каждую картинку — в замер, даже если первая уже не лист: иначе второй проход опять не знал бы остальных
        const fx = own.map(sheet);
        return own.length > 0 && fx.every(Boolean);
    };
    // Прогоны кэшируются на второй проход (замеры): метки клипов прошлого прохода — не в счёт
    for (const { r } of runs) for (const f of r.frames) delete f.clip;
    const found = [];
    runs.forEach(({ s, r }, i) => {
        if (dispatch.has(s.id)) return;
        const scenic = (p) => !NOT_CG.test(p.name) && (p.cell || p.seq || ['cg', 'layer'].includes(picKind(p.name)));
        // Смена, что забрала все картинки сцены (вся сцена — поршень), остаётся анимацией: сценарий сцены получит её альбом
        // (ниже — clip.script, gallery.js), так что сцена с репликами не пропадает и картинки не возвращаются в неподвижный альбом
        const mine = clipsOf(r.frames, blinkOf).filter((clip) => clip.some((f) => f.pics.some(scenic)) && !(clip.swap && (fade(clip) || overlay(clip))));
        for (const clip of mine) {
            const finished = composeFrames(clip, info);
            if (finished.length < 2) continue;
            for (const f of clip) f.clip = true;
            // once — игра крутит эту анимацию один круг (PA_START без цикла): плеер стоит на последнем кадре
            found.push({ id: s.id, title: sceneTitle(s, i), finished, wait: clip.reduce((a, f) => a + f.wait, 0) / clip.length, ...playOrder(clip, finished), order: found.length, ...(clip.swap ? { swap: true } : {}), ...(clip.every((f) => f.anim) && !clip.some((f) => f.loop) ? { once: true } : {}) });
        }
        // Петли параллельных страниц поверх сцены — свой клип (альбом «…#par»). Без картинок самой сцены — это кадры
        // страницы, у неё свой альбом
        for (const clip of r.parClips || []) {
            if (!clip.some((f) => f.pics.some((p) => !NOT_CG.test(p.name) && (p.cell || p.seq || ['cg', 'layer'].includes(picKind(p.name)))))) continue;
            const finished = composeFrames(clip, info);
            if (finished.length < 2 || finished.every((x) => x.par)) continue;
            for (const x of finished) delete x.par;
            found.push({ id: s.id, title: sceneTitle(s, i), finished, wait: clip.reduce((a, f) => a + f.wait, 0) / clip.length, ...playOrder(clip, finished), order: found.length, par: true, ...(clip.every((f) => f.anim) && !clip.some((f) => f.loop) ? { once: true } : {}) });
        }
    });
    // Повторы: та же анимация из комнаты воспоминаний (поверх ещё рамка «REC» или подпись), с другой страницы
    // события — оставляем самую длинную; «та же» — больше половины кадров из тех же картинок. Общее для многих
    // событий (рамка повтора, интерфейс) не в счёт; разные слои на одной основе — разные анимации
    const sig = (x) => (x.layers ? x.layers.filter((l, i) => i === 0 || (uses.get(l.name) || 0) <= CG_REUSE).map((l) => `${l.name.toLowerCase()}${l.cell ? `#${l.cell.i}` : ''}`).join('+') : x.name.toLowerCase());
    const clips = [];
    // Сначала клипы самих сцен, потом — со страницами: повтор уже известной анимации не вытесняет её альбом
    for (const c of [...found].sort((a, b) => (a.par ? 1 : 0) - (b.par ? 1 : 0) || b.finished.length - a.finished.length)) {
        const mine = new Set(c.finished.map(sig));
        // Та же петля в том же событии, но в другом темпе (PA_INIT 5 6, потом PA_INIT 5 3 — «быстрее») — стадия сцены, не повтор:
        // альбом играет обе по очереди, каждую в своём темпе
        const stage = (k) => k.id === c.id && !k.par && !c.par && Math.round(k.wait) !== Math.round(c.wait);
        const dup = clips.some((k) => { if (stage(k)) return false; const theirs = new Set(k.finished.map(sig)); const n = [...theirs].filter((x) => mine.has(x)).length; return n > 0.5 * Math.min(mine.size, theirs.size); });
        if (!dup) clips.push(c);
    }
    clips.sort((a, b) => a.order - b.order);
    // Группы: событие показывает две картинки и больше, и среди них есть CG (не портреты разговора). Кадры анимаций —
    // в клипах, не здесь
    const groups = [];
    // Кадры альбома, под которыми шла параллельная страница: снимки экрана с ней — [номер в finished, [готовые картинки],
    // plain]. finished и всё, что по нему решает сборка, — как без страниц; снимок, где видно только страницу, — нет.
    // plain — у кадра, который хоть где-то в сцене видели без страницы: кадры без снимков тоже считаются (та же CG, показанная
    // до включения страницы, оставляет себя в альбоме рядом со снимками)
    const keyOf = (x) => JSON.stringify(x.layers || x.name);
    // Кадр сцены — сплошная CG во весь экран (как основа склейки: без сдвига, масштаба, клетки и прозрачности): картинка
    // готова и без страницы
    const solidOwn = (f, own) => {
        const p = own.layers ? own.layers[0] : f.pics.findLast((q) => q.name === own.name);
        const k = p && info(p.name);
        return !!k && k.kind === 'cg' && !k.partial && !p.cell && !p.o && (Number(p.x) || 0) <= 0 && (Number(p.y) || 0) <= 0
            && Math.abs(Number(p.zx ?? 100)) * (k.fx ?? 1) >= 100 && Math.abs(Number(p.zy ?? 100)) * (k.fy ?? 1) >= 100 && Number(p.op ?? 255) >= 255;
    };
    // Страница кладёт поверх только врезки-окна (info.inset — сплошной прямоугольник на пустом холсте: окошко поцелуя у Dusk River): над готовой CG это её застывший кадр, а не часть картинки. Такой снимок в альбом CG не идёт — петля играет в сцене и
    // в альбоме «…#par», а CG остаётся чистой, как в игре до и после петли. Комната вокруг врезки сцены (Clockwork Vale 2: сцена — окно
    // на прозрачном холсте, страница рисует всё вокруг) и слои поверх CG — снимком, как раньше
    const frozen = (f, own, pics) => {
        const page = pics.filter((v) => v.par && Number(v.op ?? 255) > 0);
        return page.length > 0 && page.every((v) => info(v.name)?.inset) && solidOwn(f, own);
    };
    const shotsOf = (r, finished) => {
        if (!r.parOf) return null;
        const at = new Map(finished.map((x, k) => [keyOf(x), k]));
        const by = new Map();
        for (const f of r.frames) {
            const p = r.parOf.get(f);
            if (!p || (!p.o.length && !p.plain) || f.clip || f.alt) continue;
            const [own] = composeFrames([f], info);
            const k = own ? at.get(keyOf(own)) : undefined;
            if (k === undefined) continue;
            const e = by.get(k) || { items: [], plain: false };
            if (p.plain) e.plain = true;
            for (const pics of p.o) {
                // Врезку не снимаем: в альбоме остаётся сама CG
                if (frozen(f, own, pics)) { e.plain = true; continue; }
                const [it] = composeFrames([{ ...f, pics }], info);
                if (!it || it.par || keyOf(it) === keyOf(own) || e.items.some((y) => keyOf(y) === keyOf(it))) continue;
                e.items.push(it);
            }
            by.set(k, e);
        }
        const out = [...by].filter(([, e]) => e.items.length).map(([k, e]) => [k, e.items, e.plain]);
        return out.length ? out : null;
    };
    // --- Ветки выбора у групп. Вариант k выбора — новый прогон события с force (на этом выборе — ветка k): до выбора он
    // идёт шаг в шаг как главный (это и проверяем), из него берём кусок между opt и join этого выбора. Альбомы и кадры —
    // только из первого прогона. Меню (до выбора на маршруте ни одной CG или слоя): вариант, чьи CG не меньше чем наполовину
    // показывает главный путь другого события, — копия сцены (комната воспоминаний), его ветку не пишем. Выбор внутри
    // сюжетной сцены (CG уже были) остаётся целиком, даже если копия его варианта есть в комнате. Ограничение: продолжение
    // после выбора записано один раз, с экраном и переменными главной ветки
    // slow — сработал потолок времени (игры или сцены), а не счёт прогонов
    const budget = (cache && cache.budget) || { ms: 0, runs: 0, cut: false, left: 0, slow: false };
    if (cache) cache.budget = budget;
    const sceneMs = Number.isFinite(opts.sceneRoutesMs) ? opts.sceneRoutesMs : SCENE_ROUTES_MS;
    const gameRoutes = Number.isFinite(opts.gameRoutes) ? opts.gameRoutes : GAME_ROUTES;
    // Картинки сцены в шагах — любая картинка вида CG или слой, а не isCg: CG с копиями в комнате воспоминаний показывают
    // многие события (у Moth Lantern — до 8), и isCg считает её повтором. Тогда и сюжетная сцена («Evento Faro»: Poppy до выбора
    // Sir Edmund) выглядела бы меню, и её ветку съело бы правило копий
    const cgLike = (n) => !NOT_CG.test(n) && ['cg', 'layer'].includes(picKind(n));
    const cgNames = (list) => {
        const out = new Set();
        for (const y of list) {
            if (y.k === 'pics') { for (const p of y.pics) if (cgLike(p.name)) out.add(p.name); }
            else if (y.k === 'anim') for (const cell of Array.isArray(y.cells) ? y.cells : []) for (const p of cell || []) if (cgLike(p.name)) out.add(p.name);
        }
        return out;
    };
    // Дешёвая проверка до прогона — по командам 231 ветки: явные копии вообще не прокручиваем
    const shownIn = (cmds, [a, b]) => {
        const out = new Set();
        for (let j = a; j < b; j++) { const n = cmds[j] && cmds[j].code === 231 ? cmds[j].parameters?.[1] : null; if (typeof n === 'string' && n && !/\\v\[/i.test(n) && cgLike(n)) out.add(n); }
        return out;
    };
    const copyOf = (names, own) => {
        if (!names.size) return false;
        let other = 0;
        for (const n of names) if ((uses.get(n) || 0) - (own.has(n) ? 1 : 0) > 0) other++;
        return other * 2 >= names.size;
    };
    // Сравнение маршрутов до выбора: ветки, уже повешенные на шаги (alts, skip), и отметка «другие варианты пустые» (e) не в счёт
    // Выбор окна LL_GalgeChoiceWindow: главный вариант решается после прогонов (тот, чей остаток совпал с главным путём), поэтому его
    // номер (i у выбора, n у метки opt) в сравнение маршрутов не идёт
    const galges = new Set();
    const noAlts = function (k, v) {
        if (this && this.k === 'choice' && (k === 'alts' || k === 'skip' || k === 'e')) return undefined;
        if (this && galges.has(this.c) && ((this.k === 'choice' && (k === 'i' || k === 'g')) || (this.k === 'opt' && k === 'n'))) return undefined;
        return v;
    };
    // Хвосты после выбора сравниваем без счёта отказанных шагов у меток (r): он растёт от любой ветки, а не от того, что дальше
    const noTail = function (k, v) { return k === 'r' && this && MARK.has(this.k) ? undefined : noAlts.call(this, k, v); };
    // Хвост сцены после выбора для сравнения вариантов: пустой экран за остановленной анимацией (erased) и сама пометка не в счёт —
    // у варианта, что анимацию обошёл, пустого шага нет, а тот же экран (портреты) — без пометки; сцена после выбора та же
    const noErased = function (k, v) { return k === 'erased' && this && this.k === 'pics' ? undefined : noTail.call(this, k, v); };
    const tailOf = (list) => JSON.stringify(list.filter((y) => !(y.erased && !y.pics.length)), noErased);
    const routesOf = (s, r) => {
        if (!r.routed) return null;
        if (budget.cut) { budget.left = (budget.left || 0) + r.routed.filter((y) => y.k === 'choice' && y.c).length; return null; }
        const skipped = s.adv ? byEvents : viaCe(s);
        const own = new Set([...r.frames.filter((f) => !f.alt).flatMap((f) => f.pics.map((p) => p.name)), ...r.mentions].filter((n) => !skipped.has(n)));
        const env0 = envOf(s);
        let runs = 0;
        let size = 0;
        let broken = false;
        let spent = 0;             // мс прогонов веток этой сцены (SCENE_ROUTES_MS)
        let late = false;          // потолок времени сцены вышел: дальше выборы только считаем
        // Выборы «до конца сцены» (по порядку): вариант решает не только свой кусок, а то, что будет дальше (ставит переменную, а «Если»
        // по ней дальше кладёт другие CG; прыгает к метке). У такого выбора метка join уходит в конец списка: ветка любого варианта —
        // весь остаток сцены, главная — тоже. Метки этих выборов в каждом прогоне переносим одинаково (settle) — иначе маршрут до
        // следующего выбора не совпал бы с главным. Только у выборов верхнего уровня: вложенный «до конца» внутри ветки повторил бы
        // остаток дважды
        const whole = [];
        const settle = (sc, order) => {
            if (!order.length) return sc;
            const want = new Set(order);
            const moved = new Map();
            for (let q = sc.length - 1; q >= 0; q--) { const y = sc[q]; if (y.k === 'join' && want.has(y.c) && !moved.has(y.c)) { moved.set(y.c, y); sc.splice(q, 1); } }
            // Внутренний — раньше: метки вложены, как сами выборы
            for (const c of [...order].reverse()) if (moved.has(c)) sc.push(moved.get(c));
            return sc;
        };
        const expand = (sc, cat, force, from, to) => {
            for (let j = from; j < to && !broken; j++) {
                const x = sc[j];
                if (x.k !== 'choice' || !x.c || force.has(x.c)) continue;
                const at = cat.get(x.c);
                const n = x.o.length;
                // Варианты — ветки 402 по порядку; другое устройство блока (данные правили руками) — выбор остаётся прежним
                // Выбор окна LL_GalgeChoiceWindow своих веток не имеет: ответ — переменная, ветка — весь остаток сцены
                const main = at && at.galge ? x.g : x.i;
                if (!at || !(main >= 0) || main >= n || (!at.galge && !x.o.every((_, k) => at.branches[k] && at.cmds[at.branches[k][0] - 1]?.code === 402))) continue;
                if (!budget.cut && budget.ms > ROUTES_MS) budget.slow = true;
                if (budget.runs >= gameRoutes || budget.ms > ROUTES_MS) budget.cut = true;
                if (!late && spent > sceneMs) { late = true; budget.slow = true; }
                if (late || budget.cut) { budget.left = (budget.left || 0) + 1; continue; }
                if (at.galge) galges.add(x.c);
                const before = sc.slice(0, j);
                const menu = !cgNames(before).size;
                const pre = JSON.stringify(before, noAlts);
                // Что идёт после выбора у главного варианта: хвост за его join (с ним сравниваем хвосты других)
                const jm = sc.findIndex((y, q) => q > j && y.k === 'join' && y.c === x.c);
                const tail0 = jm < 0 ? null : tailOf(sc.slice(jm + 1));
                const skip = {};
                const got = [];
                for (let k = 0; k < n && !broken; k++) {
                    // У окна Galge прогоняем и главный вариант: главный путь сцены прошёл мимо ответа, и какой вариант ему равен — узнаем по остатку
                    if (k === x.i && !at.galge) continue;
                    if (k >= CHOICE_OPTS || runs >= ROUTES_MAX || size >= ROUTE_STEPS || budget.cut || budget.runs >= gameRoutes) { skip[k] = 'big'; continue; }
                    if (menu && !at.galge && copyOf(shownIn(at.cmds, at.branches[k]), own)) { skip[k] = 'copy'; continue; }
                    const t = Date.now();
                    let rr;
                    try { rr = runList(s.list, ces, ctx, { ...env0, force: new Map(force).set(x.c, k) }); } catch (e) { noteBroken(e, 'ветка выбора'); broken = true; break; }
                    runs++;
                    budget.runs++;
                    budget.ms += Date.now() - t;
                    spent += Date.now() - t;
                    const sc2 = settle(rr.scenario, whole);
                    const a = sc2.findIndex((y) => y.k === 'opt' && y.c === x.c);
                    // Страховка: до выбора маршрут обязан совпасть с главным — иначе это не та ветка, и у события веток нет
                    if (a < 1 || sc2[a - 1].k !== 'choice' || sc2[a - 1].c !== x.c || sc2[a].n !== k || JSON.stringify(sc2.slice(0, a - 1), noAlts) !== pre) { broken = true; break; }
                    const b = sc2.findIndex((y, q) => q > a && y.k === 'join' && y.c === x.c);
                    // Ветка упёрлась в предел (нет join) или ей отказали в шагах — обрезанную не показываем
                    if (b < 0 || sc2[b].r > sc2[a].r) { skip[k] = 'big'; continue; }
                    const rest = sc2.slice(b + 1);
                    const same = tail0 !== null && tailOf(rest) === tail0;
                    got.push({ k, sc2, rr, a, b, same, differs: tail0 !== null && !same && rest.some((y) => SHOWS.has(y.k)) });
                }
                if (broken) continue;
                // Окно Galge: главный — первый вариант, чей остаток совпал с главным путём (нет такого — первый); остальные — ветки «до конца»
                let mainK = x.i;
                if (at.galge) {
                    const same = got.find((g) => g.same);
                    mainK = same ? same.k : x.g;
                    for (let q = got.length - 1; q >= 0; q--) if (got[q].k === mainK) got.splice(q, 1);
                    delete skip[mainK];
                }
                // Ветки: до join варианта или (whole) весь остаток сцены. Предел шагов веток — общий на сцену (ROUTE_STEPS)
                const take = (all) => {
                    const alts = [];
                    const sk = { ...skip };
                    let used = 0;
                    for (const g of got) {
                        const sc2 = all ? settle([...g.sc2], [...whole, x.c]) : g.sc2;
                        const end = all ? sc2.findIndex((y, q) => q > g.a && y.k === 'join' && y.c === x.c) : g.b;
                        if (all && (g.rr.full || (g.rr.refused || 0) > sc2[g.a].r)) { sk[g.k] = 'big'; continue; }
                        const piece = sc2.slice(g.a + 1, end);
                        if (menu && copyOf(cgNames(piece), own)) { sk[g.k] = 'copy'; continue; }
                        const steps = piece.filter((y) => !MARK.has(y.k)).length;
                        if (size + used + steps > ROUTE_STEPS) { sk[g.k] = 'big'; continue; }
                        used += steps;
                        alts.push({ n: g.k, scenario: sc2, rr: g.rr, a: g.a, end, len: piece.filter((y) => SHOWS.has(y.k)).length });
                    }
                    return { alts, skip: sk, used };
                };
                let res = !force.size && got.some((g) => g.differs) ? take(true) : null;
                const all = !!res && res.alts.some((v) => v.len > 0);
                if (!all) res = take(false);
                // Интерактивный — если хоть у одного другого варианта есть своё содержание («View Event? Yes/No» с пустым «No» — прежний)
                if (!res.alts.some((v) => v.len > 0)) {
                    // Все другие варианты прогнаны, своего в них ничего, и сцена после них идёт так же, как после главного: такое меню
                    // плеер проходит молча (e). Не прогнан хоть один (предел, копия) — прежний список: что в нём, не знаем
                    if (!at.galge && got.length === n - 1 && !Object.keys(res.skip).length && got.every((g) => g.same)) {
                        x.e = 1;
                        // Тот же шаг в сценарии без меток (r.scenario: из него главный путь, если веток у сцены нет) — тоже
                        const twin = sc === r.routed ? r.scenario.filter((y) => y.k === 'choice')[sc.filter((y) => y.k === 'choice').indexOf(x)] : null;
                        if (twin) twin.e = 1;
                    }
                    continue;
                }
                if (at.galge) {
                    if (sc !== r.routed) continue;
                    // Тот же шаг в сценарии без меток (r.scenario: его склеивает scriptOf главного пути) — тем же номером
                    const twin = r.scenario.filter((y) => y.k === 'choice')[sc.filter((y) => y.k === 'choice').indexOf(x)];
                    if (twin) twin.i = mainK;
                    x.i = mainK;
                    const o = sc.find((y, q) => q > j && y.k === 'opt' && y.c === x.c);
                    if (o) o.n = mainK;
                }
                size += res.used;
                if (all) { whole.push(x.c); settle(sc, whole); }
                x.alts = res.alts.map(({ n: k, scenario }) => ({ n: k, scenario }));
                x.skip = res.skip;
                for (const v of res.alts) if (force.size + 1 < CHOICE_DEPTH && v.rr.choiceAt) expand(v.scenario, v.rr.choiceAt, new Map(force).set(x.c, v.n), v.a + 1, v.end);
            }
        };
        expand(r.routed, r.choiceAt, new Map(), 0, r.routed.length);
        if (broken) return null;
        // Для scriptOf: метки и номер c — только у выборов с ветками (и у своего выбора маршрута: по его меткам режется кусок),
        // остальные выборы — прежние шаги
        const final = (sc, mine) => {
            const keep = new Set(sc.filter((y) => y.k === 'choice' && y.alts).map((y) => y.c));
            if (mine) keep.add(mine);
            const out = [];
            for (const y of sc) {
                if (MARK.has(y.k)) { if (keep.has(y.c)) out.push(y); continue; }
                if (y.k !== 'choice' || !y.c) { out.push(y); continue; }
                const { c, alts, skip, g, ...rest } = y;
                if (alts) out.push({ ...rest, c, skip, alts: alts.map((v) => ({ n: v.n, scenario: final(v.scenario, c) })) });
                else out.push(keep.has(c) ? { ...rest, c } : rest);
            }
            return out;
        };
        return r.routed.some((y) => y.k === 'choice' && y.alts) ? final(r.routed, null) : null;
    };
    // Сценарий группы: с ветками выбора, если они есть и главный путь с ними тот же, что без них (иначе — прежний)
    // Ветки выбора не зависят от видов картинок: во втором проходе — те же, без новых прогонов
    const routeMemo = cache ? (cache.routes = cache.routes || new WeakMap()) : null;
    const scriptFor = (s, r, panel) => {
        const plain = scriptOf(r.scenario, info, panel);
        const routed = !plain.script ? null : routeMemo && routeMemo.has(r) ? routeMemo.get(r) : routesOf(s, r);
        if (routeMemo && plain.script) routeMemo.set(r, routed);
        if (!routed) return plain;
        const sc = scriptOf(routed, info, panel);
        return sc.script && JSON.stringify(stripBranches(sc.script)) === JSON.stringify(plain.script) ? sc : plain;
    };
    // Картинка-ролик MV раньше была картинкой «» и считалась вторым именем: счёт — как раньше
    const gate = (r, names) => names.length + (r.blank && !names.includes('') ? 1 : 0);
    runs.forEach(({ s, r }, i) => {
        if (dispatch.has(s.id)) return;
        const names = [...namesOf(r)];
        if (gate(r, names) >= 2 && names.some(isCg)) {
            const finished = composeFrames(r.frames.filter((f) => !f.clip), info);
            const have = new Set(finished.flatMap((x) => (x.layers ? x.layers.map((l) => l.name.toLowerCase()) : [x.name.toLowerCase()])));
            for (const m of r.mentions) if (!have.has(m) && picKind(m) === 'cg' && !NOT_CG.test(m)) finished.push({ name: m, mention: true });
            // Одна голая картинка на всю сцену (карточка, мелькнувшая в одном кадре разговора) — не сцена: если из деталей кадров
            // складывается панель, группа — разговор, как было, пока такие кадры реплики не снимали. Панель — из двух кадров и
            // больше и не меньше половины кадров: у длинной сцены с одной итоговой CG («конец») панель — три кадра из пятидесяти
            // Одна картинка с полом из карты — тоже голая картинка (склейка из одного слоя)
            const lone = finished.length === 1 && (!finished[0].layers || (finished[0].floor && finished[0].layers.length === 1 && !finished[0].layers[0].cell)) && gate(r, names) >= 3 && (() => {
                // Кадры, ушедшие в анимацию (клип), — сцена с анимацией, а не разговор
                if (r.frames.some((f) => f.clip)) return false;
                const own = r.frames;
                const panel = composeFrames(own, info, true).length;
                return panel >= 2 && panel * 2 >= own.length;
            })();
            if (finished.length && !lone) {
                const shots = shotsOf(r, finished);
                groups.push({ id: s.id, title: sceneTitle(s, i), names: names.filter((n) => !NOT_CG.test(n)), finished, ...(shots ? { shots } : {}), ...scriptFor(s, r, false) });
                return;
            }
        }
        // CG нет (или из неё ничего не сложилось: одни слои) — может, сцена-панель: два разных кадра из стопок деталей и больше
        if (gate(r, names) < 3) return;
        const finished = composeFrames(r.frames.filter((f) => !f.clip), info, true);
        if (finished.length >= 2) groups.push({ id: s.id, title: sceneTitle(s, i), names, finished, panel: true, ...scriptFor(s, r, true) });
    });
    // Событие, у которого все картинки ушли в его же анимацию (поршень на всю сцену, группы не осталось), — сцена этой анимации:
    // её сценарий получит альбом анимации (gallery.js), иначе сцена пропала бы вместе с репликами. Только первому клипу события.
    // Смена двух картинок (swap) прежде оставляла картинки сцене — её сценарий берём любой; клип из быстрых кадров — только сцену
    // с репликами (ASCENE_LINES, как у сцен с анимацией плагина): комната просмотра анимаций без слов строкой «Сцен» не становится
    {
        const grouped = new Set(groups.map((g) => g.id));
        const runOfId = new Map(runs.map((x) => [x.s.id, x]));
        const done = new Set();
        for (const c of clips) {
            if (c.par || grouped.has(c.id) || done.has(c.id) || !runOfId.has(c.id)) continue;
            done.add(c.id);
            const { s, r } = runOfId.get(c.id);
            const sc = scriptFor(s, r, false);
            if (sc.script && (clips.some((k) => k.id === c.id && k.swap) || readable(sc.script) >= ASCENE_LINES)) c.script = noSpine(sc.script);
        }
    }
    if (opts.choices) Object.assign(opts.choices, budget);
    // Названия, которые ничего не говорят: имя события — это имя говорящего («Kohana» у 84 сцен из 85: события названы по
    // персонажу) или оно повторяется у трёх сцен и больше. Тогда — «имя — карта»; если и так совпало, к имени дописывается номер
    retitle(groups, sources);
    // Spine в сценах. Блок целиком в try: на сбое сценарии групп — прежние (без шагов spine), сцен Spine нет, остальное цело
    let spineScenes = [];
    let l2dScenes = [];
    if (ctx && (ctx.spines.length || ctx.l2d.length)) {
        const spine = opts.spine;
        try {
            const out = spineBlock(runs, groups, ces, ctx, spine, isCg);
            for (const [g, script] of out.scripts) g.script = script;
            spineScenes = out.scenes;
            l2dScenes = out.l2d;
        } catch (e) {
            spine.error = e.message;
            for (const g of groups) {
                if (!g.script) continue;
                g.script = noSpine(g.script);
            }
        }
    }
    // Картинки, которые событие показывает под репликами (страницы сцены, варианты одежды по одному): кадры подряд по
    // номерам из них — не анимация
    const stills = new Set();
    for (const { r } of runs) for (const f of r.frames) if (f.msg && !f.clip && !f.anim) for (const p of f.pics) stills.add(p.name);
    // Сцены из одних роликов: событие без группы, у которого VSCENE_LINES реплик идут под его собственными роликами сцены.
    // «Стоит персонаж» — имя (VIDEO_NOT_SCENE) или тот же ролик на VSCENE_PAGES страницах одного события карты
    const pagesOf = new Map();
    const withVid = [...runs, ...vruns].filter(({ r }) => hasVid(r));
    // at — место источника (копии сцен — по нему), named — название из имени события, а не из первой реплики
    const at = new Map(sources.map((s, i) => [s.id, i]));
    const named = new Map(sources.map((s) => [s.id, !NO_NAME.test(cleanLine(s.name))]));
    // Сцены с анимацией: группа (её альбома может не достаться, тогда сцену отдают альбому анимации — g.ascene) и событие
    // без группы, где кадры одни анимации (картинок для группы нет, но реплики идут под анимацией). Сначала группы, потом
    // события без неё; из роликов (vscenes ниже) эти — только то, что те не взяли
    for (const g of groups) { g.srcAt = at.get(g.id); g.srcNamed = named.get(g.id); if (g.script) { const v = animScene(g.script); if (v) g.ascene = v; } }
    const animScenes = (skip) => {
        const grouped = new Set(groups.map((g) => g.id));
        const out = [];
        runs.forEach(({ s, r }, i) => {
            // Разбирать сценарий — дорого: сначала дешёвый отсев по шагам (есть анимация и хватает реплик)
            if (grouped.has(s.id) || skip.has(s.id) || dispatch.has(s.id) || TEST_MAP.test(s.where || '') || !r.scenario.some((x) => x.k === 'anim') || r.scenario.filter((x) => x.k === 'say').length < ASCENE_LINES) return;
            const sc = scriptOf(r.scenario, info, false);
            const v = sc.script && animScene(sc.script);
            if (v) out.push({ id: s.id, title: sceneTitle(s, i), script: noSpine(sc.script), ...v, at: at.get(s.id), named: named.get(s.id) });
        });
        return out.sort((a, b) => a.at - b.at);
    };
    // figAsk — прозрачные CG без замера, под которые просится пол (в этом проходе — без пола)
    const finish = (res) => {
        if (info.floorOf) for (const g of [...res.groups, ...res.vscenes, ...res.ascenes]) levelFloors(g, info);
        return res;
    };
    const figOut = { figAsk: [...figAsk] };
    if (!withVid.length) return finish({ groups, clips: clips.map(({ order, ...c }) => c), shown, stills, uses, loops: [...loops.values()], vscenes: [], ascenes: animScenes(new Set()), spineScenes, l2dScenes, ...figOut });
    for (const { s, r } of withVid) {
        const m = /^(m\d+e\d+)p\d+$/.exec(s.id);
        if (!m) continue;
        const own = new Set();
        for (const x of r.scenario) if (x.k === 'vid') for (const v of x.v) if (v.own) own.add(v.f);
        for (const f of own) { if (!pagesOf.has(f)) pagesOf.set(f, new Map()); const ev = pagesOf.get(f); ev.set(m[1], (ev.get(m[1]) || 0) + 1); }
    }
    const sceneVideo = (f) => !VIDEO_NOT_SCENE.test(String(f).split('/').pop()) && !(pagesOf.has(f) && Math.max(...pagesOf.get(f).values()) >= VSCENE_PAGES);
    // Группа, которой потом не достанется альбома (мёртвая или тонкая), понесёт свою сцену из роликов как гостя (g.vscene)
    for (const g of groups) if (g.script) { const v = videoScene(g.script, sceneVideo); if (v) g.vscene = { ...v, at: at.get(g.id), named: named.get(g.id) }; }
    const grouped = new Set(groups.map((g) => g.id));
    const vscenes = [];
    [...runs.map((x, i) => ({ ...x, i })), ...vruns.map((x, i) => ({ ...x, i: runs.length + i }))].forEach(({ s, r, i }) => {
        if (grouped.has(s.id) || dispatch.has(s.id) || TEST_MAP.test(s.where || '') || !hasVid(r)) return;
        const sc = scriptOf(r.scenario, info, false);
        const v = sc.script && videoScene(sc.script, sceneVideo);
        // Видео-сцена не проходит фильтр общих наборов и не получает box: врезок Spine в ней нет
        if (v) vscenes.push({ id: s.id, title: sceneTitle(s, i), script: noSpine(sc.script), ...v, at: at.get(s.id), named: named.get(s.id) });
    });
    vscenes.sort((a, b) => a.at - b.at);
    return finish({ groups, clips: clips.map(({ order, ...c }) => c), shown, stills, uses, loops: [...loops.values()], vscenes, ascenes: animScenes(new Set(vscenes.map((v) => v.id))), spineScenes, l2dScenes, ...figOut });
}

module.exports = { runList, analyze, floorBans, levelFloors, scanList, placeSources, floorCam, camKey, FLOOR_HOW, plainTitle, retitle, cycleFrom, activePage, shownItems, scriptOf, videoScene, animScene, sayLines, readable, VSCENE_LINES, ASCENE_LINES, LATE_LINES, fades, blinks, squash, speech, speechLegacy, csvDialog, dialogCsv, galgeChoice, clipsOf, composeFrames, sceneTitle, guestTitle, firstText, cleanLine, evaluate, tokenize, NOT_CG, MAX_FRAMES, TEST_MAP,
    eachStep, mapSteps, stopOrder, stopOfLine, shutStopOf, stripBranches, braceEnd, SHOWS, CHOICE_OPTS, CHOICE_DEPTH, ROUTES_MAX, ROUTE_STEPS, GAME_ROUTES, ROUTES_MS };
