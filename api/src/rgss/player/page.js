// Страница плеера игр RPG Maker XP / VX / VX Ace на сервере игр (HTML с конфигурацией отдаёт routes/rgssPlay.js).
// Без React и без кода библиотеки: конфигурация — в <script type="application/json" id="rgss-config">, язык — ?lang=,
// адрес библиотеки — ?lib=. Здесь: экран загрузки, запуск ядра (rgss-player.js), файлы игры по запросу (lazyFs.js; нет
// оглавления — пакет целиком), сейвы через сервер (saveSync.js),
// экранные кнопки и разговор с рамкой библиотеки (frontend GameFrame.jsx): уход, «Скрыть», замок, остановка игры,
// «не догружается». Всё «в игре» у MV (rpg-fixes.js) сюда не приходит — у игр RGSS этого пока нет.
// CSP страницы строгий (rgssPlay.js, PAGE_CSP): свои скрипты без inline и eval, сеть — только этот адрес. Поэтому стили —
// классами из page.css, а не атрибутом style в разметке (style-src 'unsafe-inline' есть, но привычки не заводим).
import { startRgss, chooseCore, JSPI_FAILURE, jspiRefusable } from './rgss-player.js';
import { createSaveSync } from './saveSync.js';
import { createLazyGame } from './lazyFs.js';

const config = JSON.parse(document.getElementById('rgss-config')?.textContent || '{}');
const params = new URLSearchParams(location.search);
const FRAMED = window.parent !== window;
const XP = config.engine === 'xp';

// Вид экрана загрузки и экранных кнопок. A — по умолчанию; B и C у загрузки — варианты, чтобы показать владельцу снимками
// (?look=loader-b или ?look=loader-c,pad-a). Кнопки: B (крестовина и три кнопки под картинкой, как на iPhone-пробе) ещё
// не сделан — место для него оставлено в page.css ([data-pad])
const LOOK = { loader: 'a', pad: 'a' };
for (const part of (params.get('look') || '').split(',')) {
  const m = /^(loader|pad)-([abc])$/.exec(part.trim());
  if (m) LOOK[m[1]] = m[2];
}
document.documentElement.dataset.loader = LOOK.loader;
document.documentElement.dataset.pad = LOOK.pad;

// Тексты страницы. Каждая строка — не длиннее 75 знаков (правила подсказок). Сообщения об остановке игры для рамки и
// журнала ошибок («The game closed by itself…») — по-английски, как у MV: по ним владелец ищет одинаковые сбои
const T = {
  ru: {
    core: (a, b) => `Движок — ${a} из ${b} МБ`,
    game: (a, b) => `Игра — ${a} из ${b} МБ`,
    loading: (p) => `Загрузка — ${p} %`,
    starting: 'Запускаю игру…',
    saves_failed: 'Не удалось получить сейвы с сервера',
    retry: 'Повторить',
    without: 'Играть без них',
    home: 'В библиотеку',
    stopped: 'Игра остановилась',
    old_browser: 'Браузер устарел для этой игры: нужен Safari 16 или новее',
    no_core: 'Движок для игр на VX Ace, VX и XP здесь не установлен',
    hide_back: 'Вернуть: H или касание',
    hide_back_touch: 'Коснитесь, чтобы вернуть',
    // Экранные кнопки — подписи под кнопкой и названия для чтения с экрана, как у MV (rpg-fixes: ok, menu, ok_hint…)
    stick: 'Крестовина', ok: 'ок', menu: 'меню', dash: 'бег', hide: 'скрыть', hide_hint: 'Скрыть игру',
    ok_hint: (k) => `Выбрать (${k})`, menu_hint: (k) => `Назад, меню (${k})`, dash_hint: 'Бег (Shift)', key_hint: (k) => `Клавиша ${k}`,
    offline: 'Нет сети: сейв остался в браузере и уйдёт позже',
    lost: 'Нет сети и места в браузере: не закрывайте игру',
    conflict: 'На сервере этот слот новее, ваш сейв — в истории сейвов',
    error: 'Сервер не принял сейв: он ждёт в браузере',
    // Файлы по запросу: кусок не пришёл (связь) или файл на сервере изменился посреди игры
    net_lost: (f) => `Нет связи с сервером: не загрузился ${f}`,
    net_changed: 'Игра на сервере изменилась: откройте её заново',
    too_big: (size, limit) => `Игра — ${size} МБ, в браузере запускаются игры до ${limit} МБ`,
    // Ядро сборки 3 ждёт файл с сервера дольше 2 с: страница живая, можно ждать или уйти
    waiting: 'Жду файл с сервера…',
    quit: 'Выйти',
    unsaved: 'Несохранённое пропадёт',
  },
  en: {
    core: (a, b) => `Engine — ${a} of ${b} MB`,
    game: (a, b) => `Game — ${a} of ${b} MB`,
    loading: (p) => `Loading — ${p} %`,
    starting: 'Starting the game…',
    saves_failed: 'Could not get the saves from the server',
    retry: 'Try again',
    without: 'Play without them',
    home: 'To the library',
    stopped: 'The game stopped',
    old_browser: 'This browser is too old for this game: Safari 16 or newer is needed',
    no_core: 'The engine for VX Ace, VX and XP games is not installed here',
    hide_back: 'Bring it back: H or a tap',
    hide_back_touch: 'Tap to return',
    stick: 'D-pad', ok: 'ok', menu: 'menu', dash: 'run', hide: 'hide', hide_hint: 'Hide the game',
    ok_hint: (k) => `Confirm (${k})`, menu_hint: (k) => `Back, menu (${k})`, dash_hint: 'Run (Shift)', key_hint: (k) => `Key ${k}`,
    offline: 'No network: the save stays in the browser and is sent later',
    lost: 'No network and no browser space: keep the game open',
    conflict: 'The server has a newer save in this slot; yours is in the history',
    error: 'The server did not take the save: it waits in the browser',
    net_lost: (f) => `No connection to the server: ${f} did not load`,
    net_changed: 'The game changed on the server: open it again',
    too_big: (size, limit) => `The game is ${size} MB; the browser runs games up to ${limit} MB`,
    waiting: 'Waiting for a file from the server…',
    quit: 'Quit',
    unsaved: 'Unsaved progress will be lost',
  },
  de: {
    core: (a, b) => `Engine — ${a} von ${b} MB`,
    game: (a, b) => `Spiel — ${a} von ${b} MB`,
    loading: (p) => `Laden — ${p} %`,
    starting: 'Spiel startet…',
    saves_failed: 'Spielstände vom Server nicht erhalten',
    retry: 'Erneut versuchen',
    without: 'Ohne sie spielen',
    home: 'Zur Bibliothek',
    stopped: 'Das Spiel wurde angehalten',
    old_browser: 'Browser zu alt für dieses Spiel: Safari 16 oder neuer nötig',
    no_core: 'Die Engine für VX Ace, VX und XP ist hier nicht installiert',
    hide_back: 'Zurück mit H oder Tippen',
    hide_back_touch: 'Tippen zum Zurückkehren',
    stick: 'Steuerkreuz', ok: 'ok', menu: 'Menü', dash: 'Rennen', hide: 'Ausblenden', hide_hint: 'Spiel ausblenden',
    ok_hint: (k) => `Auswählen (${k})`, menu_hint: (k) => `Zurück, Menü (${k})`, dash_hint: 'Rennen (Umschalt)', key_hint: (k) => `Taste ${k}`,
    offline: 'Kein Netz: Spielstand bleibt im Browser, wird später gesendet',
    lost: 'Kein Netz und kein Platz im Browser: Spiel offen lassen',
    conflict: 'Auf dem Server ist dieser Spielstand neuer, deiner liegt im Verlauf',
    error: 'Server hat den Spielstand nicht genommen: er wartet im Browser',
    net_lost: (f) => `Keine Verbindung zum Server: ${f} nicht geladen`,
    net_changed: 'Das Spiel hat sich auf dem Server geändert: neu öffnen',
    too_big: (size, limit) => `Das Spiel hat ${size} MB, im Browser laufen Spiele bis ${limit} MB`,
    waiting: 'Warte auf eine Datei vom Server…',
    quit: 'Beenden',
    unsaved: 'Nicht Gespeichertes geht verloren',
  },
};
const LANG = (() => {
  const want = (params.get('lang') || navigator.language || 'en').slice(0, 2).toLowerCase();
  return T[want] ? want : 'en';
})();
const t = T[LANG];
document.documentElement.lang = LANG;

// Адрес библиотеки: сообщения рамке — только туда, от рамки — только оттуда. В рамке он обязан совпасть с адресом самой рамки
// (ancestorOrigins; в Firefox его нет — там только ?lib=): ссылка с чужим ?lib= не уведёт «В библиотеку» на чужой сайт и не
// отдаст ему сообщения. Без адреса библиотеки рамке не пишем вовсе — библиотека даёт его всегда (frontend launchGame.js)
const LIB = (() => {
  try {
    const u = new URL(params.get('lib') || '');
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    const parent = FRAMED ? location.ancestorOrigins?.[0] : '';
    return parent && parent !== 'null' && parent !== u.origin ? null : u;
  } catch { return null; }
})();
const toFrame = (msg) => {
  if (!FRAMED || !LIB) return;
  try { window.parent.postMessage(msg, LIB.origin); } catch { /* рамки уже нет */ }
};

// ---------- разметка ----------
const SVG = 'http://www.w3.org/2000/svg';
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text) n.textContent = text;
  return n;
};
const svgEl = (tag, attrs) => {
  const n = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
};
// Значки — как у MV (rpg-fixes, icon): обводка, без заливки. shift — стрелка клавиши Shift (бег в VX и VX Ace)
const ICONS = {
  home: ['M3 11l9-7 9 7', 'M5.5 9.5V20h13V9.5', 'M10 20v-5h4v5'],
  chevron: ['M7 14.5l5-5 5 5'],
  shift: ['M12 4l-8 8.5h4.5V20h7v-7.5H20z'],
  hide: ['M3 3l18 18', 'M10.6 5.1A10 10 0 0 1 12 5c5 0 9 5 9 7a8.6 8.6 0 0 1-2.4 3.4M6.4 6.5C4.3 7.9 3 10.4 3 12c0 2 4 7 9 7a9.4 9.4 0 0 0 4.2-1', 'M9.9 9.9a3 3 0 0 0 4.2 4.2'],
};
const icon = (name) => {
  const s = svgEl('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false' });
  for (const d of ICONS[name]) s.append(svgEl('path', { d }));
  return s;
};

const canvas = document.getElementById('screen');

// Знак Mimikin из клеток: копия OPEN и HALF из frontend/src/brandGrid.js — держать вместе.
// «o» — глаза: пока качается, это обычные клетки; при запуске игры горят светлее
const OPEN = [
  '................', '...##########...', '..############..', '.##############.', '.##############.', '..#.#.#..#.#.#..',
  '................', '....oo....oo....', '................', '...#.#.##.#.#...', '.##############.', '.######..######.',
  '.######..######.', '.##############.', '.##############.', '................',
];
const HALF = [
  '................', '................', '................', '...##########...', '..############..', '.##############.',
  '.##############.', '..#.#.#..#.#.#..', '................', '...#.#.##.#.#...', '.##############.', '.######..######.',
  '.######..######.', '.##############.', '.##############.', '................',
];
// Крышка захлопнута — знак экрана остановки игры, как у рамки библиотеки (GameCrash: SHUT)
const SHUT = [
  '................', '................', '................', '................', '................',
  '...##########...', '..############..', '.##############.', '.##############.', '..############..',
  '.##############.', '.######..######.', '.######..######.', '.##############.', '.##############.', '................',
];
const mimicCells = [];
const mimic = svgEl('svg', { class: 'mimic', viewBox: '0 0 16 16', 'shape-rendering': 'crispEdges', 'aria-hidden': 'true', focusable: 'false' });
for (const [name, grid] of [['open', OPEN], ['half', HALF]]) {
  const g = svgEl('g', { class: `f-${name}` });
  grid.forEach((row, y) => [...row].forEach((c, x) => {
    if (c === '.') return;
    const r = svgEl('rect', { x, y, width: 1, height: 1, class: 'off' });
    mimicCells.push({ r, y, eye: c === 'o' });
    g.append(r);
  }));
  mimic.append(g);
}

const loader = el('div', 'loader');
loader.setAttribute('role', 'status');
const loaderLine = el('p', 'loader-line', ' ');
const loaderBar = el('div', 'loader-bar');
const loaderFill = el('i');
loaderBar.append(loaderFill);
const ask = el('div', 'ask');
ask.hidden = true;
loader.append(mimic, loaderLine, ask, loaderBar);

const home = el('button', 'home');
home.type = 'button';
home.setAttribute('aria-label', t.home);
home.title = t.home;
home.append(icon('home'));

const plate = el('div', 'plate');
plate.hidden = true;
plate.setAttribute('role', 'status');

const quietCover = el('div', 'quiet');
quietCover.hidden = true;
// Клавиши H на телефоне нет — строка говорит только о касании (как у MV: rpg-fixes, setupPanic)
const quietHint = el('span', 'quiet-hint', window.matchMedia?.('(pointer: coarse)').matches ? t.hide_back_touch : t.hide_back);
quietCover.append(quietHint);
// Строка гаснет сама через пару секунд (page.css): тёмный экран чужого взгляда не зовёт. Тронули мышь или нажали не ту клавишу — снова видна
const flashHint = () => { for (const a of quietHint.getAnimations?.() || []) { a.currentTime = 0; a.play(); } };
quietCover.addEventListener('pointermove', flashHint);

const fail = el('div', 'fail');
fail.hidden = true;

// Ядро сборки 3 ждёт файл дольше 2 с (lazyFs onWait): тихая строка и «Выйти». Страница при этом живая — кнопка работает
const waitBox = el('div', 'wait');
waitBox.hidden = true;
waitBox.setAttribute('role', 'status');
const waitQuit = el('button', 'btn', t.quit);
waitQuit.type = 'button';
waitBox.append(el('span', 'wait-text', t.waiting), waitQuit);

// «В библиотеку» во время игры — сначала вопрос (ниже, у home.addEventListener): дом стоит там, где у игр MV ⚙, и рука тянется к нему за меню
const leaveBox = el('div', 'leave-ask');
leaveBox.hidden = true;
leaveBox.setAttribute('role', 'alert');
const leaveYes = el('button', 'btn', t.quit);
leaveYes.type = 'button';
leaveBox.append(el('span', 'wait-text', t.unsaved), leaveYes);

document.body.append(loader, plate, waitBox, leaveBox, home, fail, quietCover);

// ---------- рамка: «Скрыть», замок, уход ----------
let quiet = false;
let session = null;
// Скрывают второпях, часто двумя касаниями подряд: первые 0,6 с касаний не слушаем, иначе второе вернуло бы картинку (как у MV:
// rpg-fixes, setupPanic). Решает миг, когда палец лёг: и на тёмный экран, и двумя пальцами. H и библиотеки это не касается
const DEAF_MS = 600;
// Возвращают тоже двумя подряд: ещё 0,4 с экран, уже прозрачный, держит касания — иначе второе приходилось на «скрыть» под ним
const TAIL_MS = 400;
let quietTail = 0;
let quietAt = 0;
let quietFinger = null;
const deaf = (at) => quiet && at - quietAt < DEAF_MS;
// «Ранее в игре» (рамка, rpg:hold): под листом игра стоит, как у MV, но только с первой картинки — грузиться он ей не мешает. freeAt —
// когда лист убрали: второе касание второпях приходилось на «скрыть» под ним (Infinity — ещё открыт: рамка говорит об этом позже касания)
let recapOn = false;
let freeAt = -Infinity;
// До старта ядра — только чёрный слой; после — ещё и пауза: кадры, скрипты и звук стоят
const applyPause = () => { if (session) session.pause(quiet || (recapOn && firstPicture)); };
function setQuiet(on) {
  if (!quiet && on) { quietAt = performance.now(); quietFinger = null; }
  const back = quiet && !on;
  quiet = !!on;
  clearTimeout(quietTail);
  quietCover.classList.toggle('gone', back);
  if (back) quietTail = setTimeout(() => { quietCover.hidden = true; }, TAIL_MS);
  else quietCover.hidden = !quiet;
  applyPause();
  toFrame({ type: 'rpg:quiet', on: quiet });
}
quietCover.addEventListener('pointerdown', (e) => { quietFinger = deaf(performance.now()) ? null : e.pointerId; });
quietCover.addEventListener('pointerup', (e) => { e.preventDefault(); if (!twoFingers && e.pointerId === quietFinger) setQuiet(false); });

// Короткое касание двумя пальцами — «Скрыть» и обратно, как у игр MV: клавиши H на телефоне нет. Пороги — rpg-fixes, setupTwoFingers
// (они же в frontend/src/twoFinger.js): второй палец лёг не позже 150 мс после первого, оба подняты не позже 350 мс после второго,
// сдвиг меньше 12 px. Кнопки и джойстик нажимают двумя пальцами сразу — это игра; угол вокруг джойстика и джойстик, вставший под
// первый палец (.float), — экран. twoFingers — жест ещё идёт: поднятый первым палец не должен снять тёмный экран раньше жеста
const GAP_MS = 150;
const UP_MS = 350;
const MOVE_PX = 12;
let twoFingers = false;
let twoOff = 0;
let tap2 = null;
const onTouch = (e) => {
  // Время самого касания, а не разбора: пока ядро считает кадр, события ждут, и быстрое касание сошло бы за долгое
  const now = e.timeStamp;
  if (e.type === 'touchstart') {
    if (e.touches.length === e.changedTouches.length) tap2 = { first: now, second: 0, dead: false, at: new Map() };
    if (!tap2) return;
    if (e.target?.closest?.('button, .stick:not(.float)') || e.touches.length > 2) tap2.dead = true;
    for (const p of e.changedTouches) tap2.at.set(p.identifier, { x: p.clientX, y: p.clientY });
    if (e.touches.length < 2 || tap2.second) return;
    tap2.second = now;
    if (now - tap2.first > GAP_MS) tap2.dead = true;
    if (!tap2.dead) { twoFingers = true; clearTimeout(twoOff); }
  } else if (tap2) {
    for (const p of e.changedTouches) {
      const o = tap2.at.get(p.identifier);
      if (o && Math.hypot(p.clientX - o.x, p.clientY - o.y) > MOVE_PX) tap2.dead = true;
    }
    if (e.type === 'touchcancel') tap2.dead = true;
    if (e.type === 'touchmove' || e.touches.length) return;
    const hit = tap2.second > 0 && !tap2.dead && now - tap2.second <= UP_MS && !deaf(tap2.first);
    tap2 = null;
    // С запасом: pointerup последнего пальца на iOS может прийти после touchend
    twoOff = setTimeout(() => { twoFingers = false; }, 60);
    if (hit) setQuiet(!quiet);
  }
};
for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) window.addEventListener(type, onTouch, { capture: true, passive: true });

window.addEventListener('message', (e) => {
  if (e.source !== window.parent || !LIB || e.origin !== LIB.origin || !e.data || typeof e.data !== 'object') return;
  const type = e.data.type;
  // Замок библиотеки спрашивает каждые 700 мс, пока не ответим, — отвечаем с первой секунды, ещё до старта ядра
  if (type === 'rpg:quiet-set') setQuiet(!!e.data.on);
  else if (type === 'rpg:quiet-toggle') setQuiet(!quiet);
  else if (type === 'rpg:hold' && e.data.when === 'play') { recapOn = !!e.data.on; freeAt = recapOn ? Infinity : performance.now(); applyPause(); }
  // «Назад» — тот же вопрос, что у дома: точек «Где вышли» у этих игр нет, несохранённое пропало бы. Второе «Назад» уходит. Под тёмным
  // экраном вопроса не видно, а отдать игру другому устройству (why: 'handoff') просят не отсюда — уходим сразу
  else if (type === 'rpg:leave-request') {
    if (e.data.why !== 'back' || quiet || !leaveBox.hidden || !askLeave(true)) leave();
    else toFrame({ type: 'rpg:stay' });
  }
  // rpg:key (снимок, перемотка, чит-меню MV) у игр RGSS ничего не значит
});

// «Прятать, когда сворачиваю» (настройки библиотеки, ?hide=1): ушли со вкладки — вернулись к тёмному экрану, а не к сцене
if (params.get('hide') === '1') {
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && !quiet) setQuiet(true); });
}

// Нажатия в рамке до библиотеки не доходят: говорим ей, что человек здесь (замок не запрёт посреди игры), не чаще раза в 10 с
let activeAt = 0;
let pressed = false;
const alive = () => {
  if (started) pressed = true;
  const now = Date.now();
  if (now - activeAt < 10e3) return;
  activeAt = now;
  toFrame({ type: 'rpg:active' });
};
for (const type of ['keydown', 'pointerdown', 'touchstart']) window.addEventListener(type, alive, { capture: true, passive: true });

// H — «Скрыть». Ловим раньше ядра (фаза перехвата на window, наш слушатель — первый): RetroArch эту клавишу не получает.
// Пока скрыто, до игры не доходит ни одна клавиша, кроме браузерных (Tab, F1–F12, сочетания с Ctrl)
const onKey = (e) => {
  if (e.code === 'KeyH' && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.type === 'keydown' && !e.repeat) setQuiet(!quiet);
    return;
  }
  if (quiet && !e.ctrlKey && !e.metaKey && e.key !== 'Tab' && !/^F\d+$/.test(e.key)) {
    e.preventDefault();
    e.stopImmediatePropagation();
    flashHint();
  }
};
window.addEventListener('keydown', onKey, true);
window.addEventListener('keyup', onKey, true);

// ---------- сейвы ----------
let plateTimer = 0;
const showPlate = (text, cls, ms) => {
  plate.textContent = text;
  plate.className = `plate ${cls}`;
  plate.hidden = false;
  clearTimeout(plateTimer);
  plateTimer = setTimeout(() => { plate.hidden = true; }, ms);
};
const showSync = (state) => {
  const text = t[state];
  if (typeof text === 'string') showPlate(text, state, state === 'lost' ? 8000 : 6000);
};
const sync = createSaveSync({ base: config.saves, id: config.id, who: config.who || '', onState: showSync });
window.addEventListener('online', () => { sync.resend(); });

// Сейвы для старта: Promise, который не отклоняется. Сервер не ответил за несколько попыток — спрашиваем человека, а ядро и игра
// тем временем качаются дальше. «Играть без них» — только очередь этого устройства
let asking = false;
function savesForStart() {
  return new Promise((resolve) => {
    const attempt = () => sync.load().then(resolve, () => {
      asking = true;
      // Строка загрузки над вопросом только мешала бы: ответа ждёт именно он
      loaderLine.hidden = true;
      ask.replaceChildren(el('p', 'ask-text', t.saves_failed));
      const row = el('div', 'ask-row');
      for (const [label, cls, go] of [[t.retry, 'btn gold', attempt], [t.without, 'btn', () => resolve(sync.queued())]]) {
        const b = el('button', cls, label);
        b.type = 'button';
        b.addEventListener('click', () => { asking = false; ask.hidden = true; loaderLine.hidden = false; lastBytesAt = Date.now(); go(); });
        row.append(b);
      }
      ask.append(row);
      ask.hidden = false;
    });
    attempt();
  });
}

// ---------- загрузка ----------
const MB = 1e6;
// Итог фазы ядра — у выбранной сборки (run ставит заново, chooseCore)
const bytes = { core: [0, config.core?.bytes || 0], game: [0, 0], system: [0, 0] };
let started = false;
let startedAt = 0;
let firstPicture = false;
let lastBytesAt = Date.now();
let lit = '';
function renderLoader(phase) {
  if (loader.hidden) return;
  const done = (p) => bytes[p][1] > 0 && bytes[p][0] >= bytes[p][1];
  const sum = (i) => bytes.core[i] + bytes.game[i] + bytes.system[i];
  const frac = phase === 'start' ? 1 : sum(1) ? Math.min(1, sum(0) / sum(1)) : 0;
  loaderFill.style.width = `${Math.round(frac * 100)}%`;
  // Клетки мимика загораются снизу по доле загрузки (как плашка загрузок библиотеки, TransferBar)
  const rows = Math.round(frac * 14);
  const want = `${rows}:${phase === 'start'}`;
  if (want !== lit) {
    lit = want;
    for (const c of mimicCells) c.r.setAttribute('class', c.eye && phase === 'start' ? 'eye' : c.y >= 15 - rows ? 'on' : 'off');
  }
  loader.classList.toggle('starting', phase === 'start');
  // Меньше 10 МБ — с десятыми: иначе маленькая игра шла бы «0 из 0 МБ»
  const mb = (n, of) => (of < 10 * MB ? (n / MB).toLocaleString(LANG, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : String(Math.round(n / MB)));
  let text;
  if (phase === 'start') text = t.starting;
  else if (LOOK.loader === 'c') text = t.loading(Math.floor(frac * 100));
  else if (!done('core')) text = t.core(mb(bytes.core[0], bytes.core[1]), mb(bytes.core[1], bytes.core[1]));
  else if (bytes.game[1] && !done('game')) text = t.game(mb(bytes.game[0], bytes.game[1]), mb(bytes.game[1], bytes.game[1]));
  else text = t.starting;
  if (loaderLine.textContent !== text) loaderLine.textContent = text;
}
function hideLoader() {
  if (loader.hidden) return;
  loader.hidden = true;
  if (session) canvas.focus({ preventScroll: true });
}

function onProgress({ phase, loaded, total }) {
  if (phase === 'start') {
    if (loaded >= total) {
      started = true;
      startedAt = Date.now();
      // Тёмный титул может не дать порога «первой картинки» — загрузчик в любом случае уходит через 15 с
      setTimeout(hideLoader, 15e3);
    }
    renderLoader('start');
    return;
  }
  if (!bytes[phase]) return;
  // Ядро приходит сжатым: Content-Length — размер gzip, а поток уже распакован. Итог фазы — из конфигурации
  bytes[phase] = [loaded, phase === 'core' ? bytes.core[1] || total : total];
  if (loaded > 0) {
    lastBytesAt = Date.now();
    if (stuck === 'load') { stuck = ''; toFrame({ type: 'rpg:unstuck' }); }
  }
  renderLoader(phase);
}
renderLoader('core');

// ---------- холст ----------
// Пропорции — по движку (XP 640×480, VX и VX Ace 544×416), а не по атрибутам холста: RetroArch сам подгоняет размер холста
// под его размер на странице, и подгонка по атрибутам замыкалась бы в петлю. Игра с другим разрешением (VX Ace бывает и
// 640×480) получит поля внутри картинки — RetroArch сохраняет её пропорции сам
const [W, H] = XP ? [640, 480] : [544, 416];
function fit() {
  const w = W;
  const h = H;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  // Телефон стоя, кнопки на экране: картинка сверху, кнопки под ней. Иначе — по центру, кнопки поверх полей
  const below = padShown && vh > vw;
  document.documentElement.classList.toggle('below', below);
  const room = below ? Math.max(vh * 0.5, vh - padRoom()) : vh;
  let cw = vw;
  let ch = (cw * h) / w;
  if (ch > room) { ch = room; cw = (ch * w) / h; }
  document.documentElement.style.setProperty('--cw', `${Math.floor(cw)}px`);
  document.documentElement.style.setProperty('--ch', `${Math.floor(ch)}px`);
  markClear();
}
// Кнопки не лежат на картинке (телефон стоя, а чаще и лёжа) — закрывать им нечего, и в покое они остаются видны (.pad.clear).
// Лёжа на картинке — «скрыть» уходит с неё под дом (.top), как у MV под ⚙; рамке говорим, сколько места справа она заняла: приглашение
// и плашка новой версии встают левее (rpg:pad-row, GameFrame)
let rowSent = -1;   // первый раз говорим и 0: в рамке могла остаться прошлая страница игры
function markClear() {
  const p = canvas.getBoundingClientRect();
  const clear = padShown && ![stick, ...buttons.children].some((b) => {
    const r = b.getBoundingClientRect();
    return r.right > p.left && r.left < p.right && r.bottom > p.top && r.top < p.bottom;
  });
  pad.classList.toggle('clear', clear);
  const top = padShown && !clear && window.innerWidth > window.innerHeight;
  hideBtn.classList.toggle('top', top);
  const right = top ? Math.round(window.innerWidth - hideBtn.getBoundingClientRect().left) : 0;
  if (right !== rowSent) { rowSent = right; toFrame({ type: 'rpg:pad-row', right }); }
}
window.addEventListener('resize', fit);
window.addEventListener('orientationchange', () => setTimeout(fit, 300));

// ---------- запуск ----------
const logTail = [];
// Строки, которые ничего не говорят о сбое: шум RetroArch про контекст OpenGL и предупреждения Ruby
const NOISE = /SET_HW_RENDER|Requesting OpenGL context|\[mkxp-z stderr\].*warning:/;
function onLog(line) {
  if (NOISE.test(line)) return;
  logTail.push(String(line).slice(0, 300));
  if (logTail.length > 20) logTail.shift();
}

// Как шла игра — строкой для журнала ошибок: кадры (только проходы, что рисуют), ожидания очереди звука и частота звука
// (rgss-player.js, stats), за последние 5 с и всего. По ней видно, тормозило ли ядро перед сбоем и в каком состоянии был звук
let perf = { at: 0, frames: 0, waits: 0, rate: '' };
function samplePerf() {
  const st = session?.stats?.();
  if (!st) return;
  const now = performance.now();
  const sec = (now - perf.at) / 1000;
  if (perf.at && sec > 0.5) perf.rate = `fps ${Math.round((st.frames - perf.frames) / sec)}, audioWaits ${Math.round((st.audioWaits - perf.waits) / sec)}/s, `;
  perf = { ...perf, at: now, frames: st.frames, waits: st.audioWaits };
}
function perfLine() {
  const st = session?.stats?.();
  const files = lazy?.active ? lazy.line() : '';
  if (!st) return files;
  // Сборка ядра: у 3 (JSPI) — сколько раз стек ждал файл и сколько чтений пришлось взять синхронно (в норме 0)
  const lz = st.lz ? ` (waits ${st.lz.suspends}, ${(st.lz.waitMs / 1000).toFixed(1)} s, sync ${st.lz.outside})` : '';
  return `[page] ${perf.rate}frames ${st.frames}, audio ${st.audio} ${st.audioRate || '-'} Hz, first picture ${st.firstPictureMs ?? '-'} ms, core ${st.core}${lz}${quiet ? ', hidden' : ''}${files ? '\n' + files : ''}`;
}

function report(body) {
  if (!config.errors) return;
  try {
    fetch(`${config.errors}/${encodeURIComponent(config.id)}`, {
      method: 'POST', keepalive: true, credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).catch(() => {});
  } catch { /* без журнала */ }
}

let crashed = false;
// Кусок не дошёл раньше — падение уже не из-за него (игра поймала ошибку чтения и шла дальше)
const LOST_MS = 10e3;
// Игра остановилась: в журнал ошибок («Ревизия», строка «не запускается» в окне игры) и рамке — её экран остановки.
// Без рамки — свой слой с текстом и «В библиотеку». lostInfo — файл не дошёл до старта (отказ loadGame)
async function crash(message, lostInfo = null) {
  if (crashed || leaving) return;
  crashed = true;
  hideLoader();
  hidePad();
  waitBox.hidden = true; // ядро могло упасть в ожидании файла: строка «Жду файл…» не должна остаться над экраном ошибки
  hideAsk();
  const scene = firstPicture ? 'RGSS' : 'Scene_Boot';
  const text = String(message || 'RGSS stopped').slice(0, 500);
  // Замер — до остановки: после stop() у сессии уже нет ядра. В конце стека, чтобы обрезка до 2000 знаков его не съела
  samplePerf();
  const tail = [...logTail, perfLine()].filter(Boolean).join('\n').slice(-2000);
  // Файл игры не дошёл (связь пропала или игру на сервере поменяли) — игра упала из-за этого, а не сама: рамке — экран
  // «не догружается» с именем файла (её текст на языке человека, игру не помечаем сломанной), в журнал — строка зависания
  const lost = lostInfo || lazy?.failedWithin(LOST_MS) || null;
  const got = lazy?.active ? (({ syncBytes, aheadBytes, mapBytes, warmBytes, bootBytes }) => syncBytes + aheadBytes + mapBytes + warmBytes + bootBytes)(lazy.stats()) : bytes.game[0];
  // Сейвы, записанные перед остановкой, — на сервер, пока страница жива (обёртка уже отдала их при выходе)
  const s = session;
  session = null;
  try { await s?.stop(); } catch { /* ядро уже вышло */ }
  // Как шли файлы — и в «Скопировать отчёт» рамки (там нет журнала страницы)
  const files = lazy?.active ? lazy.line().slice(0, 400) : '';
  if (lost) {
    report({ kind: 'hang', file: lost.path, bytes: got, message: '', stack: tail, scene });
    toFrame({ type: 'rpg:stuck', file: lost.path, bytes: got, files });
  } else {
    report({ kind: 'engine', message: text, source: '', line: 0, stack: tail, scene });
    toFrame({ type: 'rpg:crashed', message: text.slice(0, 300), plugin: '', line: 0, engine: `RGSS${config.rgss || ''}`, scene, files });
  }
  await sync.flush(4000);
  if (!FRAMED) showFail(lost ? lostText(lost) : text);
}

const baseName = (p) => String(p || '').split('/').pop();
const lostText = (info) => (info.kind === 'changed' ? t.net_changed : t.net_lost(baseName(info.path)));

function showFail(text) {
  const box = el('div', 'fail-box');
  // Подряд идущие клетки строки — одним прямоугольником пути (как gridPath библиотеки): без щелей при любом масштабе
  let d = '';
  SHUT.forEach((row, y) => row.replace(/#+/g, (run, x) => { d += `M${x} ${y}h${run.length}v1h-${run.length}z`; return run; }));
  const mark = svgEl('svg', { class: 'fail-mark', viewBox: '0 0 16 16', 'shape-rendering': 'crispEdges', 'aria-hidden': 'true', focusable: 'false' });
  mark.append(svgEl('path', { d }));
  const back = el('button', 'btn gold', t.home);
  back.type = 'button';
  back.addEventListener('click', toLibrary);
  box.append(mark, el('h2', '', t.stopped), el('p', 'fail-text', text), back);
  fail.replaceChildren(box);
  fail.hidden = false;
}

function onExit({ code, message, reason }) {
  // Сборка 3 не смогла остановить стек (бывает только у неё) — на этом устройстве дальше сборка 2: «Перезапустить» поднимет её
  if (reason === 'abort' && coreNow?.jspi && JSPI_FAILURE.test(String(message))) refuseJspi();
  // Игра закрылась сама, а человек ничего не нажимал — значит, при запуске (так закрываются игры без нужного шрифта)
  const plain = reason === 'exited' || (reason === 'quit' && !code);
  if (plain && pressed) { leave(); return; }
  if (plain) { crash('The game closed by itself during start'); return; }
  crash(message);
}

function onFirstPicture() {
  firstPicture = true;
  if (recapOn) applyPause();
  hideLoader();
  showWait();
  // Фоновая догрузка и списки карт — после первой картинки: до неё канал нужен старту
  if (lazy?.active) lazy.startBackground();
  if (stuck === 'picture') { stuck = ''; toFrame({ type: 'rpg:unstuck' }); }
}

// Браузер не умеет WebAssembly под строгим CSP ('wasm-unsafe-eval' — с Safari 16): Safari пишет про 'unsafe-eval', Chrome — «code
// generation disallowed». Просто CompileError бывает и от оборванного файла — тогда показываем его текст, а не «устарел»
const tooOld = (e) => typeof WebAssembly === 'undefined'
  || /unsafe-eval|Content Security Policy|code generation disallowed/i.test(String(e && (e.message || e)));

// Пакет или ядро заняты (сервер отдаёт не больше 3 пакетов и 8 ядер сразу) — сервер просит подождать 5 с; пробуем до 5 раз.
// Пакет перед отказом ещё ждёт места на самом сервере до 30 с (rgssPlay.js): вместе — несколько минут очереди
const BUSY_TRIES = 5;
let savesP = null;
// Игра файлами по запросу (lazyFs.js) — своя на каждую попытку запуска; null — пакет целиком (RGSS_LAZY=0 на сервере)
let lazy = null;
let troubleAt = 0;
function onTrouble(info) {
  // Кусок не дошёл, а игра пока идёт (игра сама поймала ошибку чтения) — сказать, но не чаще раза в 10 с
  if (crashed || leaving || Date.now() - troubleAt < 10e3) return;
  troubleAt = Date.now();
  waitBox.hidden = true;
  showPlate(lostText(info), 'lost', 8000);
}
// До первой картинки о загрузке говорит экран загрузки (и сторож «не догружается»), вторая строка поверх него не нужна.
// Ожидание, начатое до первой картинки и не кончившееся к ней, строка покажет с первой картинкой (onFirstPicture)
let waitNow = null;
function showWait() {
  waitBox.hidden = !waitNow || !firstPicture || crashed || leaving || !leaveBox.hidden;
}
function onWait(info) {
  waitNow = info || null;
  showWait();
}
waitQuit.addEventListener('click', () => { waitBox.hidden = true; leave(); });

// Ядро: сборка 3 (JSPI), если сервер её дал и браузер умеет, иначе сборка 2 (rgss-player.js, chooseCore). Сборка 3 не поднялась
// на этом устройстве — помним это для её хеша сборки (12 hex в адресе ядра): следующий запуск сразу берёт сборку 2, а новая
// сборка 3 получит свою попытку. Хранилище — адреса игр; чужая игра MV могла бы только заставить нас взять сборку 2
const NO_JSPI = 'mimikin.rgss.noJspi';
const jspiBuild = () => (/\/rgss\/core\/([0-9a-f]{12})\//.exec(config.coreJspi?.js || '') || [])[1] || '';
const jspiRefused = () => { try { return !!jspiBuild() && localStorage.getItem(NO_JSPI) === jspiBuild(); } catch { return false; } };
function refuseJspi() {
  try { if (jspiBuild()) localStorage.setItem(NO_JSPI, jspiBuild()); } catch { /* без памяти — сборка 3 попробует снова */ }
}
let coreNow = null;
async function run(tries = 0, noJspi = false) {
  const core = chooseCore(config, { noJspi: noJspi || jspiRefused() });
  if (!core) { crash(t.no_core); return; }
  coreNow = core;
  bytes.core = [0, core.bytes];
  if (!savesP) savesP = savesForStart();
  lazy = config.lazy?.index ? createLazyGame({ index: config.lazy.index, onTrouble, onWait, log: onLog }) : null;
  try {
    const s = await startRgss({
      canvas,
      core,
      lazy,
      game: { url: config.package, fileName: 'game.mkxpz' },
      systemFiles: config.systemFiles || [],
      engine: config.engine,
      saveTitle: config.saveTitle,
      saves: savesP,
      onProgress,
      onLog,
      onSavesChanged: (files) => { sync.push(files); },
      onFirstPicture,
      onExit,
    });
    if (leaving || crashed) { s.stop().catch(() => {}); return; }
    session = s;
    if (quiet || recapOn) applyPause();
    showPad();
    fit();
    // Клавиши — игре: фокус на холсте (рамка библиотеки отдаёт фокус странице при загрузке)
    canvas.focus({ preventScroll: true });
  } catch (e) {
    const msg = String((e && e.message) || e);
    if (/HTTP (?:429|503)\b/.test(msg) && tries < BUSY_TRIES && !leaving) {
      setTimeout(() => run(tries + 1, noJspi), 5000);
      return;
    }
    // Сборка 3 не скачалась, не скомпилировалась или не поднялась — сразу сборка 2, человек этого не видит; в журнал — почему.
    // Запоминаем отказ только когда не поднялось само ядро: обрыв скачивания — дело связи, следующий запуск снова пробует сборку 3
    if (core.jspi && e && e.phase === 'core' && !leaving && !crashed) {
      onLog(`[page] JSPI engine did not start (${msg.slice(0, 200)}${e.net ? ', network' : ''}), using build 2`);
      if (jspiRefusable(e)) refuseJspi();
      try { lazy?.stop(); } catch { /* уже */ }
      run(tries, true);
      return;
    }
    // Игра больше предела сервера — словами и с числами (сервер шлёт их в 413), а не «HTTP 413»
    if (e && e.reason === 'rgss-too-big' && e.params?.size && e.params?.limit) { crash(t.too_big(e.params.size, e.params.limit)); return; }
    // Файл до старта не дошёл (связь, игра на сервере изменилась), и пакет не помог — экран «не догружается» с именем файла
    if (e && e.lost && e.lost.path) { crash(lostText(e.lost), e.lost); return; }
    crash(tooOld(e) ? t.old_browser : msg);
  }
}

// ---------- сторож: загрузка стоит или нет картинки ----------
// Как у MV (rpg-fixes, setupLoadingHint): рамка показывает «не догружается», владельцу — строка в журнале ошибок (kind hang)
let stuck = '';
let hangReported = false;
// Под «Скрыть» игра стоит нарочно, и экран остановки лёг бы поверх тёмного — отсчёт заново с возвращения
let shownAt = 0;
setInterval(() => {
  samplePerf();
  if (crashed || leaving || stuck) return;
  const now = Date.now();
  if (quiet) { shownAt = now; return; }
  let file = '';
  let got = 0;
  if (!started && !asking && now - Math.max(lastBytesAt, shownAt) > 45e3) {
    const coreDone = bytes.core[1] > 0 && bytes.core[0] >= bytes.core[1];
    // Файлы по запросу — какого файла ждём (оглавление, файл стартового набора); пакет (и после отказа оглавления) — его имя
    file = !coreDone ? 'mkxp-z_libretro.wasm' : lazy && !lazy.stopped ? lazy.waiting : 'game.mkxpz';
    got = coreDone ? bytes.game[0] : bytes.core[0];
    stuck = 'load';
  } else if (started && !firstPicture && now - Math.max(startedAt, shownAt) > 90e3) {
    file = 'first picture';
    stuck = 'picture';
  }
  if (!stuck) return;
  toFrame({ type: 'rpg:stuck', file, bytes: got });
  if (!hangReported) {
    hangReported = true;
    // Текст строки журнала сервер пишет сам (файл и байты); замер — в стек: при «нет картинки» видно, идут ли кадры вообще
    report({ kind: 'hang', file, bytes: got, message: '', stack: perfLine(), scene: 'Scene_Boot' });
  }
}, 5000);

// ---------- уход ----------
let leaving = false;
const LIB_URL = LIB ? LIB.href : '/';
function toLibrary() {
  if (FRAMED) toFrame({ type: 'rpg:leave' });
  else location.href = LIB_URL;
}
// Сначала остановить игру (обёртка отдаст последние сейвы), дождаться отправки — рамка ждёт ответа 6 с, — потом уйти
async function leave() {
  if (leaving) return;
  leaving = true;
  hideAsk();
  const s = session;
  session = null;
  try { await s?.stop(); } catch { /* уже остановлена */ }
  await sync.flush(4000);
  toLibrary();
}
// Дом во время игры: вопрос на 4 с, уходит второе нажатие дома или «Выйти». Любое другое нажатие — играть дальше, вопрос уходит.
// На загрузке и после остановки терять нечего — уходим сразу
const ASK_MS = 4000;
let askedAt = 0;
let askTimer = 0;
function hideAsk() {
  if (leaveBox.hidden) return;
  clearTimeout(askTimer);
  if (leaveBox.contains(document.activeElement)) canvas.focus({ preventScroll: true });
  leaveBox.hidden = true;
  showWait();
}
// Показать вопрос. toGame — клавиши остаются игре. false — спрашивать не о чем: игра ещё грузится или уже остановилась
function askLeave(toGame) {
  // Картинки нет дольше 15 с — тёмный титул, загрузчик уже ушёл (onProgress)
  if (crashed || !session || !started || (!firstPicture && Date.now() - startedAt < 15e3)) return false;
  askedAt = Date.now();
  plate.hidden = true; // место у плашек одно
  leaveBox.hidden = false;
  showWait();
  askTimer = setTimeout(hideAsk, ASK_MS);
  (toGame ? canvas : leaveYes).focus({ preventScroll: true });
  return true;
}
home.addEventListener('click', (e) => {
  if (crashed) { toLibrary(); return; }
  // Второй щелчок двойного — ещё не ответ
  if (!leaveBox.hidden) { if (Date.now() - askedAt > 400) leave(); return; }
  // Нажали мышью или пальцем — клавиши остаются игре: иначе Enter («да» в игре) нажал бы дом ещё раз. С клавиатуры — на «Выйти»
  if (!askLeave(!!e.detail)) leave();
});
leaveYes.addEventListener('click', () => { leave(); });
for (const type of ['pointerdown', 'keydown']) {
  window.addEventListener(type, (e) => { if (!e.target?.closest?.('.home, .leave-ask') && e.key !== 'Tab') hideAsk(); }, { capture: true, passive: true });
}

// ---------- экранные кнопки ----------
// Как у MV (rpg-fixes, setupTouchControls; вид — #_mob_ctrl): слева джойстик, справа «да» (крупная), «меню» и «бег».
// Палец можно вести, не отрывая: направление меняется само. Без касаний кнопки гаснут, чтобы меньше закрывать текст
let padShown = false;
let touched = false;
const pad = el('div', 'pad');
pad.hidden = true;
const zone = el('div', 'stick-zone');
const stick = el('div', 'stick glass');
stick.setAttribute('role', 'application');
stick.setAttribute('aria-label', t.stick);
const dirEls = {};
for (const d of ['up', 'down', 'left', 'right']) {
  const i = el('i', 'dir');
  i.dataset.dir = d;
  i.append(icon('chevron'));
  dirEls[d] = i;
  stick.append(i);
}
const knob = el('div', 'knob');
stick.append(knob);
const buttons = el('div', 'buttons');
// Как Z, X и A у MV: на кнопке — клавиша, которую ждёт игра этого движка (rgss-player.js, retroPadKeys: да — C в XP и Z в VX
// и VX Ace, нет — X, третья — Z в XP и Shift в VX и VX Ace), под ней — что она делает. Бега у XP своего нет (его дают
// скрипты игры), поэтому подписи у третьей кнопки в XP нет, как у A в MV
const BTN = XP
  ? [['ok', 'C', t.ok, t.ok_hint('C')], ['cancel', 'X', t.menu, t.menu_hint('X')], ['dash', 'Z', '', t.key_hint('Z')]]
  : [['ok', 'Z', t.ok, t.ok_hint('Z')], ['cancel', 'X', t.menu, t.menu_hint('X')], ['dash', '', t.dash, t.dash_hint]];
for (const [name, key, cap, hint] of BTN) {
  const b = el('button', `btn-${name} glass`);
  b.type = 'button';
  b.dataset.btn = name;
  b.setAttribute('aria-label', hint);
  b.append(key ? el('span', 'label', key) : icon('shift'));
  if (cap) b.append(el('span', 'cap', cap));
  buttons.append(b);
}
pad.append(zone, stick, buttons);
// «Скрыть» — отдельная золотая кнопка Mimikin, как у MV (#_btn_hide): стоя внизу посередине, лёжа над джойстиком. Не в .pad: вместе с
// ним в покое она гасла бы, а искать её приходится второпях
const hideBtn = el('button', 'btn-hide glass');
hideBtn.type = 'button';
hideBtn.hidden = true;
hideBtn.setAttribute('aria-label', t.hide_hint);
hideBtn.append(icon('hide'), el('span', 'cap', t.hide));
hideBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); if (performance.now() - freeAt >= 400) setQuiet(true); });
document.body.append(pad, hideBtn);

const press = (name, down) => { if (session) session.pressButton(name, down); };
// Место под кнопками под картинкой (телефон стоя)
const padRoom = () => Math.min(260, Math.max(190, window.innerWidth * 0.55));

function showPad() {
  if (padShown || !session || crashed) return;
  if (!(touched || window.matchMedia?.('(pointer: coarse)').matches)) return;
  padShown = true;
  pad.hidden = hideBtn.hidden = false;
  fit();
  sleepSoon();
}
function hidePad() {
  if (!padShown) return;
  padShown = false;
  pad.hidden = hideBtn.hidden = true;
  releaseStick();
  fit();
}
window.addEventListener('touchstart', () => { touched = true; showPad(); }, { capture: true, passive: true });

let idleTimer = 0;
const wake = () => { pad.classList.remove('idle'); clearTimeout(idleTimer); };
const sleepSoon = () => {
  clearTimeout(idleTimer);
  // Мерим ещё раз: экран могли повернуть, пока джойстик стоял под пальцем
  idleTimer = setTimeout(() => { if (stickId === null && !held.size) { markClear(); pad.classList.add('idle'); } }, 3500);
};

// Касания по кнопкам — не странице: iOS иначе начинала бы выделение (лупа), прокрутку и масштаб
for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel', 'contextmenu']) {
  for (const n of [pad, hideBtn]) n.addEventListener(type, (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
}

// Джойстик: палец лёг на сам джойстик — направление от его середины (как крестовина: стрелка нажата сразу); лёг рядом, в углу —
// джойстик встаёт под палец, направление — куда потянул. Ось меняется, только когда другая явно перевешивает: у диагонали
// направление иначе дрожало бы между двумя
let stickId = null;
let stickDir = null;
let origin = null;
function pickDir(dx, dy, current) {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  const horiz = dx > 0 ? 'right' : 'left';
  const vert = dy > 0 ? 'down' : 'up';
  if (current === horiz) return ay > ax * 1.25 ? vert : horiz;
  if (current === vert) return ax > ay * 1.25 ? horiz : vert;
  return ax >= ay ? horiz : vert;
}
function setStickDir(dir) {
  if (dir === stickDir) return;
  if (stickDir) { press(stickDir, false); dirEls[stickDir].classList.remove('on'); }
  stickDir = dir;
  if (dir) { press(dir, true); dirEls[dir].classList.add('on'); }
}
function moveStick(e) {
  const radius = stick.offsetWidth / 2;
  const dx = e.clientX - origin.x;
  const dy = e.clientY - origin.y;
  const dist = Math.hypot(dx, dy);
  const travel = radius * 0.42;
  const k = dist > travel ? travel / dist : 1;
  knob.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
  // Мёртвая зона в середине: палец, просто лежащий на джойстике, героя не двигает
  setStickDir(dist < radius * 0.22 ? null : pickDir(dx, dy, stickDir));
}
function startStick(e) {
  if (stickId !== null) return;
  e.preventDefault();
  stickId = e.pointerId;
  try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* без захвата — не страшно */ }
  const r = stick.offsetWidth / 2;
  const rest = { x: stick.offsetLeft + r, y: stick.offsetTop + r };
  const onStick = Math.hypot(e.clientX - rest.x, e.clientY - rest.y) <= r;
  if (onStick) origin = rest;
  else {
    origin = { x: e.clientX, y: e.clientY };
    // Джойстик — под пальцем, но целиком на экране
    const bx = Math.min(Math.max(origin.x, r + 4), window.innerWidth - r - 4);
    const by = Math.min(Math.max(origin.y, r + 4), window.innerHeight - r - 4);
    stick.classList.add('float');
    stick.style.transform = `translate(${bx - rest.x}px, ${by - rest.y}px)`;
    origin = { x: bx, y: by };
  }
  stick.classList.add('drag');
  wake();
  moveStick(e);
}
function releaseStick() {
  stickId = null;
  stick.classList.remove('float', 'drag');
  stick.style.transform = '';
  knob.style.transform = '';
  setStickDir(null);
}
for (const target of [zone, stick]) {
  target.addEventListener('pointerdown', startStick);
  target.addEventListener('pointermove', (e) => { if (e.pointerId === stickId) { e.preventDefault(); moveStick(e); } });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    target.addEventListener(type, (e) => { if (e.pointerId === stickId) { releaseStick(); sleepSoon(); } });
  }
}

// Кнопки: каждое касание отдельно (два пальца на двух кнопках), палец можно увести — кнопка отпустится сама
const held = new Set();
for (const b of buttons.querySelectorAll('[data-btn]')) {
  const name = b.dataset.btn;
  const ids = new Set();
  b.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    wake();
    if (ids.has(e.pointerId)) return;
    ids.add(e.pointerId);
    try { b.setPointerCapture(e.pointerId); } catch { /* пусть */ }
    if (ids.size === 1) { b.classList.add('on'); held.add(name); press(name, true); }
  });
  const up = (e) => {
    if (!ids.delete(e.pointerId) || ids.size) return;
    b.classList.remove('on');
    held.delete(name);
    press(name, false);
    sleepSoon();
  };
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(type, up);
}

// Первое нажатие или касание после старта убирает загрузчик: картинка уже может быть, просто тёмная
for (const type of ['keydown', 'pointerdown']) {
  window.addEventListener(type, () => { if (started) hideLoader(); }, { capture: true, passive: true });
}

fit();
run();
