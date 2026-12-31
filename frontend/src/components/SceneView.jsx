import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLayer } from '../layers';
import { writeSceneSound, readSceneSound, readSceneLang, writeSceneLang, AUTO_PACES, readAutoPace, writeAutoPace, readSceneAuto, writeSceneAuto, readSceneWhole, writeSceneWhole, useZoom } from '../galleryView';
import { SeekLine } from './VideoSeek';
import { languageTitle } from '../formatLanguage';
import ScenePick from './ScenePick';
import ViewerMore from './ViewerMore';
import { BAR_PHONE } from '../viewerBar';
import { tipOf } from '../richTip';
import { IconClose, IconChevronLeft, IconChevronRight, IconPlay, IconPause, IconSound, IconMute, IconSkip, IconExpand, IconFillHeight, IconHourglass, IconHeart, IconHeartLine, IconTalkOff, IconTextNow, IconToStart, IconTranslate } from './icons';
import { setLevel, fadeLevel, release } from '../soundLevel';
import MimicLoader from './MimicLoader';
import SceneChoice from './SceneChoice';
import SceneMove from './SceneMove';
import { gameLocked } from '../foundScenes';
import { readSceneAt, writeSceneAt, forgetSceneAt, sigOf } from '../viewResume';
import { keepAwake } from '../keepAwake';
import { fillBy, fillPlan, FILL_MIN } from '../fillView';
import { containIn, slotOf, stopsOf, heard, LOOPED, rate, volume, fold } from '../sceneFold';
import { isStop, isReal, isQuiet, playable, pickOf, routeOf, stopOrder, shapeOf, allSteps, endsAfter, firstPicOf, isLocked, seedPicks, openAtLock, cutAtShut, partAt, partsFor, partsIn, putPart, keyOf, menuOf, everyTime } from '../sceneRoute';
import { tidyTitle, optionName } from '../sceneName';
import { shakeAt } from '../sceneShake';
import { useMedia } from '../useMedia';
import { reducedMotion } from '../motion';
import { frameMs } from '../sceneMove';
import { deviceOn, useDeviceViewer, makeStill, markFailed, makePlayer } from '../galleryDevice';
import { deviceOf } from '../galleryWork/work.js';
import { saveFav } from '../favSave';
import { WAITS, wait, whyNot, loadPart } from '../galleryNet';
import PictureNote from './PictureNote';
import { asset, galleryUrl } from '../apiUrl';

// Сцена из события игры: картинки, реплики, музыка и звуки по порядку — без запуска игры. Шаги присылает сервер
// (services/gallery.js, scene): pic (номер файла), anim (кадры по кругу или один раз, звуки кадров), say, choice, snd, stop,
// wait, fx (вспышка, тряска, затемнение; тон экрана не берём), rep (границы повторов цикла), vid (ролики на экране игры), vwait (игра
// ждёт конца ролика), spine (врезка Spine: слой на холсте SceneSpine, ленивом; pic.box — где на экране игры картинка) и l2d (модель Live2D: то же на холсте SceneLive2D); pic с номером −1 убирает картинку; язык текста — lang и langs, если вариантов несколько. Двигатель (createEngine) —
// обычный объект вне React: звук и таймеры не должны перерисовывать окно и теряться между кадрами. У выбора с ветками (choice
// с b, метка join) плеер ждёт вариант кнопками (SceneChoice) и идёт по маршруту из выбранных вариантов (sceneRoute.js)

const MAX_WAIT = 6;       // секунд на паузу события: игра ждёт кадры анимации, которых здесь нет
const TYPE_CPS = 55;      // знаков в секунду, пока реплика печатается
// Кадров заранее: анимация до следующей реплики не ждёт, пока сервер склеит кадр. На телефоне меньше: в режиме «это устройство»
// каждая склейка заранее занимает его же очередь, и кадр, нужный сейчас, стоял бы за ними
const AHEAD = typeof navigator !== 'undefined' && deviceOf(navigator.userAgent || '', navigator.maxTouchPoints || 0).phone ? 12 : 40;
const AHEAD_AT_ONCE = 6;  // запросов заранее одновременно: каждая склейка — работа сервера
const ANIM_MIN_MS = 16;   // мс на кадр анимации: чаще экран всё равно не обновляется
const ANIM_FIRST = 3;     // кадров анимации (с сервера), с которыми она начинается: остальные догружаются, пока она идёт
const CROSS_MIN = 4;      // кадров игры: плавная смена короче глазом не видна, кадр просто сменяется
const LOOP_SHOWS = 4000;  // показов в порядке плеера устройства у круга с кадра r: разгон, потом круг столько раз (потом всё снова)
const DARK_STOPS = 5;     // реплик подряд под чёрным: больше — возврат потерялся, затемнение снимаем сами
const VID_LOAD = 3000;    // мс на первый кадр ролика: дольше — идём дальше без него
const VID_UNKNOWN = 8000; // мс ждать конец ролика, пока не знаем его длину (6000 — длина не число)
const PRELOAD = 2;        // роликов, что подгружаем заранее: больше телефону не потянуть
const PART_LINES = 6;     // за сколько реплик до выбора подгружаем его длинные ветки (свой файл у каждой, sceneRoute.js)
const PART_AHEAD = 3;     // сколько таких веток сразу: на выборе их бывает до восьми, а возьмут одну
const PART_SLOW = 250;    // мс, после которых у взятого варианта пишем, что ветка грузится: быстрый ответ не мигает
// Дорожки звука на окно сцены по каналам. Создаются один раз и дальше только меняют файл: iPhone пускает звук без касания лишь у
// элемента, который уже играл из касания («Авто», начало сцены, «продолжить с места», «Смотреть подряд» идут без касаний).
// loop — музыка, фон и голоса по кругу (по дорожке на канал события: музыка, до четырёх фонов — sceneFold.BGS_MAX — и голос), anim — звуки
// кадров анимации
const CHANNELS = { voice: 2, se: 4, me: 1, anim: 6, loop: 6 };
// Тихий WAV на 50 мс (8 кГц, 8 бит): им дорожку «будят» на касании — чужой файл ради этого качать незачем
const SILENT = (() => {
  const n = 400;
  const b = new Uint8Array(44 + n);
  const v = new DataView(b.buffer);
  const str = (o, x) => { for (let i = 0; i < x.length; i++) b[o + i] = x.charCodeAt(i); };
  str(0, 'RIFF'); v.setUint32(4, 36 + n, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 8000, true); v.setUint32(28, 8000, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true); str(36, 'data'); v.setUint32(40, n, true);
  b.fill(128, 44);
  return `data:audio/wav;base64,${btoa(String.fromCharCode(...b))}`;
})();
// Дорожки, что уже играли из касания, и набор дорожек закрытой сцены: следующая сцена той же очереди («Смотреть подряд») встаёт в ту же
// отрисовку и берёт его себе — со своими, новыми, она на iPhone молчала бы до первого касания. Не взяли сразу — отпускаем
const woke = new WeakSet();
let spare = null;
const dropChans = (chans) => { for (const el of Object.values(chans || {}).flat()) { release(el); el.removeAttribute('src'); el.load(); } };
const leaveChans = (chans) => {
  if (!chans) return;
  if (spare) { clearTimeout(spare.timer); dropChans(spare.chans); }
  for (const el of Object.values(chans).flat()) { el.onended = null; el.onerror = null; if (el.dataset.f) { el.src = SILENT; delete el.dataset.f; } }
  spare = { chans, timer: setTimeout(() => { spare = null; dropChans(chans); }) };
};
const takeChans = () => {
  if (!spare) return null;
  const { chans, timer } = spare;
  clearTimeout(timer);
  spare = null;
  return chans;
};
const GONE_DIM = 0.5;     // сила затемнения картинки, которую игра убрала посреди разговора
const GONE_MS = 600;      // мс, за которые она темнеет
const SKIP_MS = 120;      // мс на реплику при пропуске: текст мелькает, как пропуск в игре
const SKIP_SPEED = 8;     // во сколько раз быстрее паузы, анимации и переходы, пока идёт пропуск
const PEEK_MS = 150;      // мс покоя пальца на полосе реплик, прежде чем просить картинку строки: склейка — работа сервера
const WHEEL_MS = 250;     // мс между шагами колеса: не чаще, сколько ни крути
const WHEEL_GAP = 160;    // мс тишины колеса — новый жест
const WHEEL_MIN = 12;     // px прокрутки в начале жеста, прежде чем шагнуть: лёгкое касание тачпада — не шаг
const WHEEL_NOTCH = 50;   // px за событие — щелчок колеса мыши: одинаковые щелчки подряд — это крутят, а не инерция
const BAR_IDLE_MS = 3000; // мс без касаний, после которых панель крупной картинки (и у телефона лёжа) гаснет
// Телефон лёжа: панель и полоса реплик лежат на CG — гаснут всегда, как у крупной картинки
const PHONE_LAND = '(orientation: landscape) and (max-height: 500px) and (pointer: coarse)';
const GLIDE_MS = 200;     // мс хода увеличения по кнопке и клавише; щипок и колесо — сразу, за пальцем
const CTRL_HOLD_MS = 300; // мс удержания Ctrl без колеса, прежде чем включить пропуск: Ctrl + колесо — увеличение, не пропуск
const CHOICE_MS = 6000;   // мс × темп «Авто» ждёт выбор в очереди («Смотреть подряд» с «Авто»), потом берёт подсвеченный вариант
const SWAP_GUARD = 450;   // мс после того, как в ряду сменилась кнопка: второе касание двойного не нажимает ту, что встала на её место
const CHOICE_GUARD = 300; // мс после появления выбора, когда Enter его не берёт: кто листал реплики Enter, выбор не проскочит
// Клавиши, которые в открытом списке панели (темп, язык) и в меню «⋯» — их, а не листание реплик; буквы и Esc и там работают, как везде
const LIST_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Backspace', ' ', 'Enter']);
const menuOpen = (root) => !!root?.querySelector('.viewer-more-btn[aria-expanded="true"]');
// Жест на этих местах — их, а не увеличение: кнопки панели, полоса реплик, списки и кнопки выбора, «К картинке», язычок панели
const OWN_TOUCH = '.scene-bar, .scene-close, .scene-seek, .scene-pick, .scene-choose, .scene-intro, .scene-handle';
// Номер реплики, с которой открыть (по stopOrder: сначала верхний список, потом ветки выборов): с текстом text — ближайшая к
// at с таким текстом (у выбора — варианты через перевод строки, как в поиске по репликам); не нашлась — at (дальше последней
// не встанем: picksTo)
const stopOf = (steps, at, text) => {
  let best = -1;
  if (text) for (const { step: s, no } of stopOrder(steps)) if ((s.k === 'say' ? s.text : (s.o || []).join('\n')) === text && (best < 0 || Math.abs(no - at) < Math.abs(best - at))) best = no;
  return best >= 0 ? best : at;
};
const imageUrl = (id, f) => galleryUrl(id, 'image', f);
const audioUrl = (id, f) => galleryUrl(id, 'audio', f);
const videoUrl = (id, f) => galleryUrl(id, 'video', f);
// Режим смешивания ролика на картинке: 1 — сложение, 2 — умножение, 3 — экран
const blendOf = (b) => (b === 1 ? (window.CSS?.supports?.('mix-blend-mode', 'plus-lighter') ? 'plus-lighter' : 'screen') : b === 2 ? 'multiply' : b === 3 ? 'screen' : '');
// Умеет ли браузер прозрачный WebM: крошечный ролик с нулевой прозрачностью рисуем на холсте. Один раз за сессию; ответа нет
// за 3 с или любая ошибка — «не умеет» (прозрачный ролик тогда не кладём на CG: она остаётся, как без роликов)
let alphaProbe = null;
const alphaOk = () => alphaProbe || (alphaProbe = new Promise((done) => {
  const v = document.createElement('video');
  const timer = setTimeout(() => done(false), 3000);
  const end = (ok) => { clearTimeout(timer); done(ok); };
  v.muted = true;
  v.playsInline = true;
  v.onloadeddata = () => {
    try {
      const c = document.createElement('canvas');
      c.width = 16;
      c.height = 16;
      const g = c.getContext('2d');
      g.drawImage(v, 0, 0, 16, 16);
      end(g.getImageData(8, 8, 1, 1).data[3] < 128);
    } catch { end(false); }
  };
  v.onerror = () => end(false);
  v.src = asset('/alpha-test.webm');
  v.play?.().catch(() => {});
}));

function createEngine(game, live, ui) {
  // anim — играющая анимация; cur и old — две картинки поверх неподвижной (old держит прежний кадр, пока он гаснет); loaded
  // и bad — кадры, что загрузились и что нет; flight — что грузится; res — кто ждёт кадр; chans — дорожки звука по каналам (CHANNELS),
  // blocked — голос, которому браузер отказал без касания; regions — повторы
  // цикла [откуда, докуда]; dark — экран затемнён; quiet — переход на строку, пока тянут полосу (без звука и подгрузки вперёд);
  // jump — на какую реплику перешли (полоса, «назад»): она встаёт целиком, без печати заново; peek — таймер покоя пальца
  // play — маршрут: шаги по выбранным вариантам (sceneRoute.js), всё ниже идёт по нему, а не по data.steps; у старого
  // сценария это сами шаги. picks — какой вариант взят у выбора (keyOf → номер: у того же меню второй раз — свой), taken — какие варианты
  // меню (c) уже брали в этом показе
  // gone — игра картинку убрала, а разговор идёт (шаг gone): она остаётся приглушённой; coming — картинка ещё грузится, mv — как ей
  // прийти (move), sizes — размеры файлов открытых картинок
  const e = { gone: false, coming: false, seen: -1, dimmed: false, mv: null, moveNo: 0, sizes: new Map(), data: null, play: [], picks: new Map(), taken: new Map(), stops: [], cursor: 0, at: -1, gen: 0, timer: 0, quiet: false, jump: -1, peek: 0, loops: {}, want: {}, shots: new Set(), voice: null, meOn: false, picToken: 0, pending: null, shown: -1, pic: -1, fades: new Set(), fading: {}, asked: new Set(), queue: [], loading: 0,
    anim: null, animUp: false, animToken: 0, animPend: null, cur: null, old: null, loaded: new Set(), bad: new Set(), flight: new Set(), res: new Map(), chans: null, blocked: null, regions: [], dark: false, darkStops: 0,
    // Ролики: vids — слой на место (slot → { el, v, of, ready, old }), vidList — что сейчас задано шагом vid, vidPend — кто ещё грузится,
    // vbad — ролики, что не открылись, pre — подгруженные заранее, vtoken — какое ожидание ролика сейчас, alpha — умеет ли браузер
    // прозрачный WebM, dead — окно закрыто
    // spine — слои Spine и Live2D на экране (id → шаг), spinePend — ждём ли холст (в settled не при пропуске)
    box: null, vids: new Map(), vidList: [], vidPend: null, vbad: new Set(), pre: [], vtoken: 0, alpha: false, dead: false, spine: new Map(), spinePend: null,
    // Режим «это устройство» (live.dev, galleryDevice.js): urls — номер картинки → адрес, которым она открылась (blob: устройства или
    // сервера); plain — кадры, которые идут только с сервера (анимация, которую плеер устройства не доиграл); animBad — такие анимации;
    // canvas — холст плеера устройства для анимаций; stop — отмена работы устройства (картинки в рабочем потоке), когда окно закрыли;
    // why — почему картинка не пришла и после повторов (galleryNet.js whyNot)
    // parts — длинные ветки, что грузятся (номер файла → обещание); branch — какой вариант взяли и ждём (hold)
    parts: new Map(), branch: null, urls: new Map(), plain: new Set(), animBad: new Set(), canvas: null, stop: null, why: new Map() };
  const audible = () => live.sound && !live.hidden;
  // Что сейчас видно в окне: seen — номер картинки, dimmed — приглушена ли она. С этого начинается движение следующей (move)
  const stand = (i, box) => { e.seen = i; ui.setPic(i, box); };
  const veil = (on, now, ms) => { e.dimmed = on; ui.gone(on, now, ms); };
  // Громкость звука сцены — из шага события, как в игре: музыка, голос и эффекты вместе. Через setLevel: на iPhone volume не работает
  const lvl = (vol) => volume(vol);

  // Дорожки канала: создаются при первом звуке окна, все сразу — касание «будит» каждую (wake)
  const chan = (ch) => {
    if (!e.chans) {
      e.chans = {};
      for (const [c, n] of Object.entries(CHANNELS)) e.chans[c] = Array.from({ length: n }, () => { const el = new Audio(SILENT); el.preload = 'auto'; return el; });
    }
    return e.chans[ch];
  };
  // Свободная дорожка канала (не занята звуком); свободной нет — самая давняя, её звук обрывается. Взятая уходит в конец очереди
  const take = (ch) => {
    const list = chan(ch);
    const el = list.find((x) => !e.shots.has(x)) || list[0];
    if (e.shots.has(el)) { el.pause(); e.shots.delete(el); if (e.voice === el) e.voice = null; }
    list.splice(list.indexOf(el), 1);
    list.push(el);
    return el;
  };
  const aim = (el, f, again = true) => {
    // Файл не загрузился (сеть моргнула) — просим заново: сам элемент второй раз его не возьмёт
    if (el.dataset.f === f && !(again && el.error)) { try { el.currentTime = 0; } catch { /* ещё не загружен */ } return; }
    el.src = audioUrl(game, f);
    el.dataset.f = f;
  };
  // Дорожка музыки, фона или голоса по кругу: своя у канала (свободная из loop; кончились — от канала, что уже молчит: каналов у фонов
  // за сцену бывает много; и только потом новая — её iPhone до касания не пустит)
  const loopEl = (kind) => {
    if (e.loops[kind]) return e.loops[kind];
    const mine = new Set(Object.values(e.loops));
    let el = chan('loop').find((x) => !mine.has(x));
    if (!el) {
      const want = heard(e.want);
      const idle = Object.keys(e.loops).find((x) => !want[x] && !e.fading[x]);
      if (idle) { el = e.loops[idle]; delete e.loops[idle]; }
    }
    if (!el) { el = new Audio(SILENT); chan('loop').push(el); }
    el.loop = true;
    e.loops[kind] = el;
    return el;
  };

  // Музыка и фон: играет то, что событие включило последним; то же имя — не с начала (игра так и делает)
  const loop = (kind) => {
    const w = heard(e.want)[kind];
    let el = e.loops[kind];
    // Музыка гаснет плавно (stopLoop) — не обрываем её, если звук тронули посреди затухания: пауза придёт в его конце.
    // Звук выключили — тогда пауза сразу
    if (!w) { if (!e.fading[kind] || !audible()) el?.pause(); return; }
    // Та же музыка включена снова посреди затухания — затухание отменяем, иначе она доиграет на нулевой громкости
    if (e.fading[kind]) { e.fading[kind](); e.fades.delete(e.fading[kind]); e.fading[kind] = 0; }
    // el.error — файл не загрузился: просим заново, иначе музыка молчала бы до конца сцены
    if (!el || el.dataset.f !== w.f || el.error) {
      el = loopEl(kind);
      el.pause();
      el.src = audioUrl(game, w.f);
      el.dataset.f = w.f;
    }
    setLevel(el, lvl(w.vol));
    el.playbackRate = rate(w.pitch);
    // Не дали запустить (Safari без касания) — получится при следующем нажатии (resume)
    // Джингл прерывает только музыку: фон под ним играет дальше
    if (audible() && !(e.meOn && kind === 'bgm')) el.play().catch(() => {}); else el.pause();
  };
  const loopAll = () => { for (const kind of new Set([...Object.keys(e.want), ...Object.keys(e.loops)])) loop(kind); };
  const stopLoop = (kind, fade) => {
    e.want[kind] = null;
    const el = e.loops[kind];
    if (!el) return;
    if (!(fade > 0) || !audible()) { el.pause(); return; }
    if (e.fading[kind]) { e.fading[kind](); e.fades.delete(e.fading[kind]); }
    // Затухание — ходом громкости (fadeLevel): на iPhone — узлом Web Audio, иначе шагами volume
    const stop = fadeLevel(el, 0, fade * 1000, () => {
      e.fades.delete(stop);
      if (e.fading[kind] === stop) e.fading[kind] = 0;
      if (!e.want[kind] || e.loops[kind] !== el) el.pause();
    });
    e.fades.add(stop);
    e.fading[kind] = stop;
  };
  // Одиночный звук на дорожке канала; done — когда он кончился, не открылся или его не пустили. Дорожку прежнего звука, что
  // ещё занята, не трогаем: done сверяет, тот ли звук на ней сейчас
  const sound = (ch, s, done) => {
    const el = take(ch);
    aim(el, s.f);
    setLevel(el, lvl(s.vol));
    el.playbackRate = rate(s.pitch);
    e.shots.add(el);
    const job = {};
    el.__job = job;
    const end = (err) => { if (el.__job !== job) return; el.__job = null; e.shots.delete(el); done?.(el, err); };
    el.onended = () => end();
    el.onerror = () => end();
    el.play().catch((err) => end(err));
    return el;
  };
  const shot = (s) => {
    if (!audible()) return;
    // Голос не накладывается на голос: говорит один. При пропуске ни голос, ни звук не начинаем — реплика уйдёт через
    // такт, а звуки каждой реплики слились бы в шквал; музыка и фон (циклы) играют
    if (s.kind === 'voice' && e.voice) { e.voice.pause(); e.shots.delete(e.voice); e.voice.__job = null; e.voice = null; }
    if (s.kind === 'voice') e.blocked = null;
    if (live.skip) return;
    const voice = s.kind === 'voice';
    const el = sound(voice ? 'voice' : 'se', s, (x, err) => {
      if (e.voice === x) e.voice = null;
      // Голос без касания не пустили (iPhone): сыграем его на следующем касании, если реплика ещё на экране
      if (voice && err?.name === 'NotAllowedError') e.blocked = { s, at: e.at };
    });
    if (voice) e.voice = el;
  };
  // Одиночные звуки и джингл — долой насовсем: конца оборванного звука ждать не от кого, и музыка после джингла иначе не вернулась бы
  const cutShots = () => {
    for (const el of e.shots) { el.pause(); el.__job = null; }
    e.shots.clear();
    e.voice = null;
    e.meOn = false;
  };
  // Джингл: музыка на его время замолкает
  const jingle = (s) => {
    if (!audible()) return;
    e.meOn = true;
    e.loops.bgm?.pause();
    sound('me', s, () => { e.meOn = false; loop('bgm'); });
  };
  // Касание: дорожки, что ещё ни разу не играли из жеста, «будим» тихим звуком — дальше iPhone даёт им играть без касаний.
  // Занятые звуком и играющая музыка не трогаем: их запускает само касание (loopAll, голос из blocked). Играющую дорожку — тоже:
  // звук кадра анимации (chirp) не в shots, и тихий звук вместо него оборвал бы его на первом касании
  const wake = () => {
    chan('voice');
    const wanted = new Set(Object.entries(e.loops).filter(([kind]) => e.want[kind]).map(([, el]) => el));
    for (const el of Object.values(e.chans).flat()) {
      if (woke.has(el) || e.shots.has(el) || wanted.has(el) || !el.paused) continue;
      if (el.dataset.f) { el.src = SILENT; delete el.dataset.f; }
      const p = el.play();
      if (!p?.then) { woke.add(el); continue; }
      p.then(() => { woke.add(el); if (!e.shots.has(el) && !wanted.has(el) && !el.dataset.f) el.pause(); }, () => {});
    }
  };

  // Картинка меняется, когда загрузилась: склейку сервер делает не мгновенно, а реплика не должна уйти вперёд картинки.
  // Анимация поверх неё убирается тоже только теперь — чужой кадр не мелькает
  const show = (i, box, mv) => {
    const f = e.data.files[i];
    if (f === undefined) return;
    e.gone = false;
    if (mv || i !== e.pic) e.mv = mv || null;
    // Та же картинка с другим местом на экране игры (шаг pic с новым box): картинка стоит, врезка Spine встаёт по-новому
    if (i === e.pic && !e.animUp) { if (mv && !e.coming) move(i); stand(i, box); if (!e.coming) veil(false); return; }
    e.pic = i;
    e.coming = true;
    const token = ++e.picToken;
    // Яркость возвращается вместе с новой картинкой, а не раньше: прежняя не вспыхивает, пока новая грузится
    e.pending = loadPic(i, 'high').then((ok) => { if (token === e.picToken && !e.dead) { e.coming = false; move(ok ? i : -1); stand(i, box); veil(e.gone, true); ui.picLost(ok === false ? e.why.get(i) : ''); if (!e.anim) animOff(); } });
  };
  // Движение, с которым приходит картинка i (e.mv): слой над готовым кадром ведёт к нему от того, что видно сейчас. Нет движения, идёт
  // пропуск или просят меньше движения — слоя нет, и прежний снимается: стоит готовый кадр. Растворение, что ещё идёт, не обрываем, оно
  // над новым: так картинки гаснут и в игре. Кадр анимации на холсте устройства с собой не возьмёшь — тогда сразу готовый кадр; анимация,
  // что уже пошла поверх, — тоже
  const move = (i) => {
    const { mv } = e;
    e.mv = null;
    const from = e.animUp ? e.cur?.getAttribute('src') : e.seen >= 0 ? api.picUrl(e.seen) : '';
    if (i < 0 || !mv || e.gone || e.anim || live.skip || reducedMotion() || (e.animUp && !from)) { ui.move(null); return; }
    ui.move({ n: ++e.moveNo, mv, ms: frameMs(mv.d, live.speed), src: api.picUrl(i), size: e.sizes.get(i) || [1, 1], from: from || '', dim: e.dimmed ? GONE_DIM : 0 });
  };
  // «Ещё раз» у картинки, которая не пришла: пришла — встаёт на место, реплика не сдвигается
  const again = () => {
    const i = e.pic;
    const token = e.picToken;
    ui.picLost('');
    loadPic(i, 'high').then((ok) => { if (token === e.picToken && !e.dead) ui.picLost(ok === false ? e.why.get(i) : '', true); });
  };
  // Картинка i: открыть (браузер её раскодирует и держит в кэше) — ответ, открылась ли. На устройстве — адрес blob: от galleryWork;
  // не вышло там — с сервера, как без режима. Адрес, которым открылась, — в e.urls: его и показывает окно. Окно закрыли, пока
  // устройство её готовило (dispose отменяет e.stop), — null: ни сервера, ни отметки «не открылась»
  const loadPic = (i, priority) => {
    const f = e.data.files[i];
    const server = imageUrl(game, f);
    const open = (url) => new Promise((done) => {
      const img = new Image();
      img.onload = () => { e.urls.set(i, url); e.sizes.set(i, [img.naturalWidth, img.naturalHeight]); ui.picReady(i); done(true); };
      img.onerror = () => done(false);
      img.src = url;
    });
    // С сервера — с повторами сбоя сети: реплику это не держит дольше обычного (settled), а картинка догонит
    const openServer = async () => {
      for (let k = 0; ; k++) {
        if (await open(server)) return true;
        const why = await whyNot(server);
        if (e.dead) return null;
        if (why === 'gone' || k >= WAITS.length) { e.why.set(i, why); return false; }
        await wait(WAITS[k]);
        if (e.dead) return null;
      }
    };
    // Сцену уже закрыли: запоздалый вызов (pump после очередного then) не заводит новый контроллер — его никто не отменит
    if (e.dead) return Promise.resolve(null);
    if (!live.dev || e.plain.has(i)) return openServer();
    if (!e.stop) e.stop = new AbortController();
    return makeStill(game, f, { priority, signal: e.stop.signal }).then((url) => open(url).then((ok) => {
      if (ok) return true;
      markFailed(game, f);
      return openServer();
    }), (err) => (err?.name === 'AbortError' ? null : openServer()));
  };
  // Картинки нет совсем (под роликом на чёрном): −2 — убрали; −1 — ещё ничего не показывали
  const clearPic = () => {
    e.pic = -2;
    e.picToken++;
    e.pending = null;
    e.gone = false;
    e.coming = false;
    ui.move(null);
    stand(-2);
    veil(false);
    ui.picLost('');
    animOff();
  };
  // Игра картинку убрала, а разговор идёт: она темнеет наполовину и так стоит до следующей, анимация замирает на своём кадре. Экран
  // под затемнением игры или идёт пропуск — темнеет сразу: когда чёрное уйдёт, картинка уже приглушена, а не гаснет вдогонку. Ещё
  // грузится — встанет уже приглушённой (show). d — кадров игры, за которые она погасла там; сразу — темнеет нашим ходом
  const dim = (d) => {
    halt();
    e.gone = true;
    ui.move(null);
    if (!e.coming) veil(true, e.dark || live.skip, frameMs(d, live.speed));
  };
  // Следующие картинки сцены — заранее: все кадры до следующей реплики (и хоть две за ней), не больше AHEAD; кадры анимаций
  // — все, без счёта: анимация начинается с первыми, остальные догоняют её на ходу
  const ahead = () => {
    const want = new Set();
    const frames = new Set();
    const vids = new Set();
    let spineAt = -1;
    let l2dAt = -1;
    let lines = 0;
    for (let j = e.cursor; j < e.play.length && want.size < AHEAD; j++) {
      const s = e.play[j];
      if (isStop(s)) lines++;
      if (isStop(s) && want.size >= 2) break;
      if (s.k === 'pic' && s.i >= 0 && s.i !== e.pic) want.add(s.i);
      // На устройстве кадры анимации готовит её плеер, когда она начнётся (окном, а не все)
      else if (s.k === 'anim') { if (!live.dev || e.animBad.has(animKey(s))) for (const i of s.f) frames.add(i); }
      else if (s.k === 'vid' && lines < 2) for (const v of s.v) vids.add(v.f);
      // Набор Spine, что понадобится в ближайших двух репликах и ещё не на экране: подгружаем в кэш, не разбирая
      else if (s.k === 'spine' && !s.off && lines < 2 && spineAt < 0 && ![...e.spine.values()].some((x) => x.k === 'spine' && x.s === s.s)) spineAt = s.s;
      else if (s.k === 'l2d' && !s.off && lines < 2 && l2dAt < 0 && ![...e.spine.values()].some((x) => x.k === 'l2d' && x.s === s.s)) l2dAt = s.s;
    }
    // На выборе — ещё первая картинка каждого другого варианта: какой ни возьмут, он откроется сразу
    const ch = e.play[e.at];
    if (isReal(ch) && e.cursor === e.at + 1) {
      ch.o.forEach((_, k) => {
        if (k === api.picked(ch) || !playable(ch, k) || isLocked(ch, k, e.taken.get(ch.c))) return;
        const i = firstPicOf(e.data.steps, e.picks, ch, k);
        if (i >= 0 && i !== e.pic) want.add(i);
      });
    }
    partsAhead();
    if (spineAt >= 0) ui.warm(spineAt);
    if (l2dAt >= 0) ui.warmL2d(l2dAt);
    for (const i of [...want, ...frames]) if (!e.asked.has(i)) { e.asked.add(i); e.queue.push(i); }
    pump();
    preload([...vids]);
  };
  // --- Длинные ветки (sceneRoute.js): шаги ветки — отдельным ответом сервера. Загрузилась — встаёт на своё место в шагах, и дальше она
  // такая же, как остальные. Сцену за это время сменили (другой язык, пересобрали) — ответ не к ней
  const need = (p) => {
    const steps = e.data.steps;
    let job = e.parts.get(p);
    if (!job) {
      job = live.part(p, e.data).then((list) => {
        if (e.dead || e.data.steps !== steps) return;
        putPart(steps, p, list);
        ui.grown();
        // Ветка могла быть вариантом по умолчанию (главный закрыт, seedPicks): маршрут стоял на выборе, теперь он длиннее
        reroute();
        if (!e.quiet && isReal(e.play[e.at])) ahead();
      });
      e.parts.set(p, job);
      // Не вышло из-за сети — в следующий раз просим снова; ветки больше нет (404) — незачем
      job.catch((err) => { if (err.why !== 'gone' && e.parts.get(p) === job) e.parts.delete(p); });
    }
    return job;
  };
  // Заранее: ветки ближайших выборов, пока человек читает реплики перед ними. Закрытые («Без спойлеров») — только когда откроют
  const partsAhead = () => {
    let left = PART_AHEAD;
    let lines = 0;
    for (let j = Math.max(0, e.at); j < e.play.length && lines <= PART_LINES; j++) {
      const s = e.play[j];
      if (isStop(s)) lines++;
      for (const k of Object.keys(s.far || {}).map(Number)) {
        if (!partAt(s, k) || isLocked(s, k, e.taken.get(s.c))) continue;
        if (left-- <= 0) return;
        need(partAt(s, k)).catch(() => {});
      }
    }
  };
  // Взяли вариант, чья ветка ещё не загружена: выбор ждёт её на экране и идёт дальше сам. Ушли с выбора или взяли другой — уже не ждём.
  // Не пришла — окно говорит почему и даёт «Ещё раз» (branchLost)
  const hold = (p, k) => {
    const { gen } = e;
    const mine = {};
    e.branch = mine;
    ui.branch(null);
    const here = () => e.branch === mine && gen === e.gen && !e.dead;
    const slow = setTimeout(() => { if (here()) ui.branch({ k, why: 'load' }); }, PART_SLOW);
    need(p).then(() => { clearTimeout(slow); if (here()) { ui.branch(null); api.choose(k); } },
      (err) => { clearTimeout(slow); if (here()) ui.branch({ k, why: err.why || 'net' }); });
  };
  const pump = () => {
    while (e.loading < AHEAD_AT_ONCE && e.queue.length) {
      const i = e.queue.shift();
      e.loading++;
      e.flight.add(i);
      loadPic(i, 'low').then((ok) => {
        e.loading--;
        e.flight.delete(i);
        if (ok !== null) (ok ? e.loaded : e.bad).add(i);
        for (const wake of e.res.get(i) || []) wake();
        e.res.delete(i);
        if (!e.dead) pump();
      });
    }
  };
  const frameReady = (i) => (e.loaded.has(i) || e.bad.has(i) ? Promise.resolve() : new Promise((wake) => e.res.set(i, [...(e.res.get(i) || []), wake])));

  // --- Анимация плагина под репликами. Кадры пишем прямо в две картинки поверх неподвижной (их вешает окно: attach), а не
  // через состояние React — кадров десятки в секунду
  // Холст плеера устройства: прячем и отпускаем его память (на iPhone она общая у всех холстов страницы)
  const canvasOff = () => { if (e.canvas) { e.canvas.removeAttribute('data-on'); e.canvas.width = 0; e.canvas.height = 0; } };
  const animOff = () => {
    e.animUp = false;
    for (const el of [e.cur, e.old]) if (el) { el.removeAttribute('src'); el.style.transition = ''; el.style.opacity = ''; }
    canvasOff();
    ui.anim(false);
  };
  const halt = () => {
    if (e.anim) clearTimeout(e.anim.timer);
    // Плеер устройства: кадры закрыть, работу отменить; последний кадр остаётся на холсте до animOff (как src у картинок)
    e.anim?.p?.destroy();
    e.anim = null;
    e.animToken++;
    e.animPend = null;
    if (e.chans) for (const el of e.chans.anim) el.pause();
  };
  // Звук кадра — на дорожке звуков анимации: свободная с тем же файлом (без новой загрузки), иначе любая свободная, иначе самая
  // давняя (её звук начинается заново)
  const chirp = (sd) => {
    if (!audible()) return;
    const list = chan('anim');
    const el = list.find((x) => x.dataset.f === sd.f && (x.paused || x.ended)) || list.find((x) => x.paused || x.ended) || list[0];
    list.splice(list.indexOf(el), 1);
    list.push(el);
    // Не открылся — заново не просим: кадры идут по кругу сами, и запросам не было бы конца
    aim(el, sd.f, false);
    setLevel(el, volume(sd.vol));
    el.playbackRate = rate(sd.pitch);
    try { el.currentTime = 0; } catch { /* ещё не загружен */ }
    el.play().catch(() => {});
  };
  // Кадр k: на второй картинке остаётся прежний и гаснет за x кадров игры (плавная смена, как в плагине)
  const put = (a, k, cross) => {
    const { cur, old } = e;
    if (!cur) return;
    const src = imageUrl(game, e.data.files[a.s.f[k]]);
    const x = cross ? a.s.x?.[k] || 0 : 0;
    if (x >= CROSS_MIN && old && cur.getAttribute('src')) {
      old.style.transition = 'none';
      old.src = cur.getAttribute('src');
      old.style.opacity = '1';
      cur.src = src;
      old.getBoundingClientRect();
      old.style.transition = `opacity ${(x * 1000) / 60 / live.speed}ms linear`;
      old.style.opacity = '0';
    } else {
      cur.src = src;
      if (old) { old.style.transition = 'none'; old.style.opacity = '0'; }
    }
  };
  // Кадра ещё нет (сервер склеивает его на ходу) — на экране остаётся прежний, темп идёт дальше: анимация начинается с первыми
  // кадрами, а не ждёт все
  const frame = (a, p) => {
    if (e.anim !== a) return;
    const k = a.ok[p];
    if (e.loaded.has(a.s.f[k])) {
      put(a, k, a.at >= 0);
      a.at = p;
      // Неподвижную картинку прячем, когда первый кадр уже нарисован
      if (!a.drawn) { a.drawn = true; Promise.resolve(e.cur.decode?.()).catch(() => {}).then(() => { if (e.anim === a) { ui.anim(true); veil(false); } }); }
    }
    if (a.s.s && !a.last) for (const sd of a.s.s) if (sd.t >= a.cum[k] && sd.t < a.cum[k] + a.s.d[k]) chirp(sd);
    const last = p === a.ok.length - 1;
    // Один раз — последний кадр так и стоит; по кругу — с кадра r (разгон играет один раз)
    if (last && !a.s.loop) { a.next = -1; return; }
    a.next = last ? Math.max(0, a.ok.findIndex((q) => q >= (a.s.r || 0))) : p + 1;
    a.timer = setTimeout(() => tick(a), Math.max(ANIM_MIN_MS, (a.s.d[k] * 1000) / 60 / live.speed));
  };
  // Скрыто (H): кадры стоят, пока не вернут (refresh)
  const tick = (a) => {
    a.timer = 0;
    if (e.anim === a && !live.hidden) frame(a, a.next);
  };
  // last — разовая анимация, что к этой реплике уже доиграла (переход на строку): сразу последний кадр, без звуков кадров
  const beginAnim = (s, key, last) => {
    const ok = s.f.map((f, k) => k).filter((k) => !e.bad.has(s.f[k]));
    // Ни один кадр не загрузился — остаётся картинка
    if (!ok.length || !e.cur) { veil(false); return; }
    let t = 0;
    const a = { s, key, ok, cum: s.d.map((d) => (t += d) - d), at: -1, next: -1, timer: 0, last, drawn: false };
    e.anim = a;
    e.animUp = true;
    // Доигравшая разовая — один кадр, последний. «Меньше движения» анимацию CG не трогает: она — содержание сцены, а не
    // украшение (стояла одним кадром, и её звуки молчали)
    const one = last;
    frame(a, one ? (s.loop ? Math.max(0, ok.findIndex((q) => q >= (s.r || 0))) : ok.length - 1) : 0);
    if (one) { clearTimeout(a.timer); a.timer = 0; a.next = -1; }
  };
  // --- Анимация на холсте плеера устройства (режим «это устройство»): кадры готовит galleryWork.player окном вперёд, и анимация идёт,
  // как только готов первый кадр, а не все. Темп — задержки кадров (s.d), круг с кадра r — порядком показа: разгон, потом круг
  // LOOP_SHOWS показов. Плавной смены кадров (x) у холста нет — кадр сменяется сразу. Плеер не доиграл — эта анимация как раньше,
  // кадрами с сервера
  const deviceAnim = (s, key, last) => {
    const n = s.f.length;
    let t = 0;
    const cum = s.d.map((d) => (t += d) - d);
    const ms = s.f.map((_, k) => Math.max(ANIM_MIN_MS, ((s.d[k] || 0) * 1000) / 60));
    const r = s.loop ? Math.max(0, Math.min(n - 1, s.r || 0)) : 0;
    const order = [];
    if (r > 0) {
      for (let k = 0; k < n; k++) order.push(k);
      while (order.length < LOOP_SHOWS) for (let k = r; k < n; k++) order.push(k);
    }
    const one = last;
    const a = { s, key, dev: true, p: null, last, one, done: false, speed: live.speed, drawn: false };
    e.anim = a;
    e.animUp = true;
    a.p = makePlayer(e.canvas, game, {
      files: s.f.map((i) => e.data.files[i]),
      ...(order.length ? { seq: order, delays: order.map((k) => ms[k]) } : { delays: ms }),
      fps: 60,
      speed: live.speed,
      onFrame: (k) => {
        if (e.anim !== a) return;
        // Первый кадр на холсте — неподвижную картинку прячем (как у картинок анимации после decode)
        if (!a.drawn) { a.drawn = true; e.canvas.setAttribute('data-on', ''); ui.anim(true); veil(false); }
        if (a.speed !== live.speed) { a.speed = live.speed; a.p.setSpeed(live.speed); }
        if (s.s && !a.last) for (const sd of s.s) if (sd.t >= cum[k] && sd.t < cum[k] + s.d[k]) chirp(sd);
        // Один раз — последний кадр так и стоит
        if (!s.loop && k === n - 1) { a.done = true; a.p.pause(); }
      },
      onError: () => {
        e.animBad.add(key);
        for (const i of s.f) e.plain.add(i);
        if (e.anim === a) { e.anim = null; a.p.destroy(); startAnim(s, last); }
      },
    });
    // Доигравшая разовая: один кадр — последний
    if (one) a.p.seek(s.loop ? r : n - 1);
    else if (!live.hidden) { a.p.seek(0); a.p.play(); } else a.p.seek(0);
  };
  const animKey = (s) => JSON.stringify([s.f, s.d, s.loop, s.r, s.x]);
  const startAnim = (s, last = false) => {
    const key = animKey(s);
    if (s.loop && e.anim && e.anim.key === key) return;
    halt();
    e.gone = false;
    if (live.dev && e.canvas && !e.animBad.has(key) && s.f.length) { deviceAnim(s, key, last); return; }
    // Кадрами с сервера (режим «сервер» или плеер устройства не доиграл): холст прежней анимации устройства убираем — иначе её
    // последний кадр так и стоял бы поверх новой. Пока первых кадров нет — неподвижная картинка
    if (e.canvas?.hasAttribute('data-on')) { canvasOff(); if (!e.cur?.getAttribute('src')) ui.anim(false); }
    const token = e.animToken;
    // Кадры — вперёд очереди, по порядку показа: анимацию сцены не задерживает то, что грузится заранее
    const need = [...new Set(s.f)].filter((i) => !e.loaded.has(i) && !e.bad.has(i));
    for (const i of need) e.asked.add(i);
    e.queue = [...need.filter((i) => !e.flight.has(i)), ...e.queue.filter((i) => !need.includes(i))];
    pump();
    // Начинаем с первыми ANIM_FIRST кадрами (доигравшая разовая — с последним), остальные догружаются на ходу. Реплика ждёт первый
    // кадр (settled), не дольше 6 с
    const first = last ? [s.f[s.f.length - 1]] : [...new Set(s.f)].slice(0, ANIM_FIRST);
    e.animPend = frameReady(first[0]);
    Promise.all(first.map(frameReady)).then(() => { if (token === e.animToken) beginAnim(s, key, last); });
  };
  // --- Ролики. Слои <video> лежат в рамке экрана игры (e.box): положение и размер — в долях рамки, поэтому ролик и картинка
  // под ним сходятся при любом размере окна. Запускаются без звука и «внутри страницы» (iOS не открывает их на весь экран);
  // звук включается, когда он разрешён и браузер даёт, и при нажатии
  const vidRate = (L) => Math.max(0.25, Math.min(4, ((L.v.rate || 100) / 100) * live.speed));
  const hear = (L) => {
    const el = L.el;
    el.playbackRate = vidRate(L);
    if (!audible() || L.skip || !((L.v.vol ?? 100) > 0)) { el.muted = true; return; }
    setLevel(el, (L.v.vol ?? 100) / 100);
    if (!el.muted) return;
    el.muted = false;
    // Без касания браузер звук не даёт: остановит ролик или откажет — играем дальше без звука
    const mute = () => { el.muted = true; if (!L.v.pause) el.play().catch(() => {}); };
    if (!L.v.pause) el.play().catch(mute);
    setTimeout(() => { if (el.paused && !el.ended && !L.v.pause && e.vids.get(L.v.s) === L) mute(); }, 250);
  };
  const place = (L) => {
    const { el, v } = L;
    const css = el.style;
    const sw = e.data?.screen?.w || 816;
    const sh = e.data?.screen?.h || 624;
    if (v.fit) { Object.assign(css, { left: '0', top: '0', width: '100%', height: '100%', objectFit: 'contain' }); return; }
    // Размер — после loadedmetadata; до него слой скрыт
    if (!el.videoWidth) return;
    const pic = v.s[0] === 'p';
    const zx = pic ? v.zx ?? 100 : 100;
    const zy = pic ? v.zy ?? 100 : 100;
    const w = (el.videoWidth * Math.abs(zx)) / 100;
    const h = (el.videoHeight * Math.abs(zy)) / 100;
    css.left = `${((v.x - (v.o ? w / 2 : 0)) / sw) * 100}%`;
    css.top = `${((v.y - (v.o ? h / 2 : 0)) / sh) * 100}%`;
    css.width = `${(w / sw) * 100}%`;
    css.height = `${(h / sh) * 100}%`;
    css.transform = zx < 0 || zy < 0 ? `scale(${zx < 0 ? -1 : 1}, ${zy < 0 ? -1 : 1})` : '';
    css.opacity = pic ? String((v.op ?? 255) / 255) : '';
    css.mixBlendMode = pic ? blendOf(v.b) : '';
  };
  const kill = (L) => {
    if (L.old) kill(L.old);
    L.old = null;
    L.el.pause();
    release(L.el);
    L.el.removeAttribute('src');
    L.el.load();
    L.el.remove();
  };
  const destroyVids = () => {
    for (const L of e.vids.values()) kill(L);
    e.vids.clear();
    e.vidList = [];
    e.vidPend = null;
    e.vtoken++;
    ui.vidOn(false);
  };
  // Конец ролика: следующий по цепочке (nx) встаёт на его место; без «keep» кончившийся ролик гаснет
  const ended = (L) => {
    if (e.vids.get(L.v.s) !== L) return;
    if (L.v.nx) {
      const { nx, ...rest } = L.v;
      const next = newLayer({ ...rest, f: nx.f, loop: nx.loop, x: nx.x, y: nx.y }, e.box, L);
      next.of = L.of;
      e.vids.set(L.v.s, next);
      place(next);
      hear(next);
    } else if (!L.v.loop && !L.v.keep) L.el.style.visibility = 'hidden';
  };
  // old — слой, который новый сменит на этом месте. Отдаём сразу, а не после: подгруженный заранее ролик бывает готов
  // уже здесь, и прежний слой, приставленный потом, так и играл бы под новым
  const newLayer = (v, box, old = null) => {
    const i = e.pre.findIndex((q) => q.f === v.f);
    const el = i >= 0 ? e.pre.splice(i, 1)[0].el : document.createElement('video');
    el.className = 'scene-vid';
    el.muted = true;
    el.defaultMuted = true;
    el.playsInline = true;
    el.setAttribute('playsinline', '');
    el.autoplay = true;
    el.preload = 'auto';
    el.loop = !!v.loop;
    el.style.visibility = 'hidden';
    const L = { el, v, of: v.f, old, ready: null };
    L.ready = new Promise((done) => {
      let timer = 0;
      L.fin = () => { clearTimeout(timer); done(); };
      // Новый слой определился (есть кадр или ролик не открылся) — прежний на этом месте убираем, без чёрного кадра между ними
      const drop = () => { if (L.old) { kill(L.old); L.old = null; } };
      const failed = () => { e.vbad.add(v.f); el.style.display = 'none'; drop(); L.fin(); };
      if (e.vbad.has(v.f)) { drop(); done(); return; }
      timer = setTimeout(L.fin, VID_LOAD);
      const loaded = () => {
        el.style.visibility = '';
        drop();
        if (L.v.pause) el.pause();
        L.fin();
      };
      // Подгруженный заранее мог получить кадр или ошибку раньше: событий «loadeddata» и «error» уже не будет
      if (el.readyState >= 2) loaded(); else if (el.error) failed(); else el.addEventListener('loadeddata', loaded, { once: true });
      el.addEventListener('error', failed, { once: true });
    });
    el.addEventListener('loadedmetadata', () => place(L));
    el.addEventListener('ended', () => ended(L));
    if (!el.getAttribute('src')) el.src = videoUrl(game, v.f);
    box.appendChild(el);
    el.play().catch(() => L.fin());
    return L;
  };
  // Ролики экрана по списку шага vid: тот же файл на том же месте не перезапускаем, а двигаем; новый — слоем, который
  // сменит прежний, когда загрузится; ушедшие снимаем. Прозрачный ролик над картинкой или другим роликом браузер без
  // прозрачности нарисовал бы чёрным квадратом — такой слой не показываем
  const applyVids = (list) => {
    e.vidList = list;
    const box = e.box;
    if (!box) return;
    const keep = new Set(list.map((v) => v.s));
    for (const [slot, L] of [...e.vids]) if (!keep.has(slot)) { kill(L); e.vids.delete(slot); }
    const pend = [];
    list.forEach((v, k) => {
      let L = e.vids.get(v.s);
      if (!L || L.of !== v.f) {
        L = newLayer(v, box, L || null);
        e.vids.set(v.s, L);
        pend.push(L.ready);
      } else {
        L.v = v;
        L.el.loop = !!v.loop;
        if (v.pause && !L.el.paused) L.el.pause();
        else if (!v.pause && L.el.paused && !L.el.ended) L.el.play().catch(() => {});
      }
      L.skip = !!v.a && !e.alpha && (e.pic >= 0 || e.animUp || k > 0);
      L.el.style.zIndex = String(k);
      L.el.style.display = L.skip || e.vbad.has(v.f) ? 'none' : '';
      place(L);
      hear(L);
    });
    e.vidPend = Promise.all(pend);
    ui.vidOn(list.length > 0);
  };
  // Игра ждёт конца ролика (vwait): до «ended»; по кругу — до конца текущего круга. Запас — таймер (в нём же нажатие
  // пропускает ожидание): длина неизвестна — 8 с, не число — 6 с; ошибка ролика ожидание кончает
  const waitVideo = (L, gen) => {
    const el = L.el;
    const tok = e.vtoken;
    const off = () => { el.removeEventListener('ended', over); el.removeEventListener('error', over); el.removeEventListener('loadedmetadata', arm); el.removeEventListener('durationchange', arm); };
    const over = () => { off(); if (tok === e.vtoken && gen === e.gen && e.timer) { clearTimeout(e.timer); go(gen); } };
    const arm = () => {
      clearTimeout(e.timer);
      const d = el.duration;
      const ms = el.readyState < 1 ? VID_UNKNOWN : !Number.isFinite(d) ? 6000 : ((Math.max(0, d - el.currentTime) / vidRate(L)) + (L.v.loop ? 0.3 : 1.5)) * 1000;
      e.timer = setTimeout(over, ms);
    };
    el.addEventListener('ended', over);
    el.addEventListener('error', over);
    el.addEventListener('loadedmetadata', arm);
    el.addEventListener('durationchange', arm);
    arm();
  };
  // Ролики, что понадобятся в ближайших двух репликах: невидимые, без звука; слой берёт готовый, когда подойдёт его шаг
  const preload = (list) => {
    e.pre = e.pre.filter((q) => { if (list.includes(q.f)) return true; q.el.removeAttribute('src'); q.el.load(); return false; });
    for (const f of list) {
      if (e.pre.length >= PRELOAD) break;
      if (e.pre.some((q) => q.f === f) || e.vbad.has(f) || [...e.vids.values()].some((L) => L.of === f)) continue;
      const el = document.createElement('video');
      el.muted = true;
      el.playsInline = true;
      el.preload = 'auto';
      el.src = videoUrl(game, f);
      e.pre.push({ f, el });
    }
  };
  // Затемнение: слой над картинкой и под текстом; переход — столько же, сколько в игре
  const fade = (s) => {
    e.dark = !!s.o;
    if (!s.o) e.darkStops = 0;
    ui.fade({ o: s.o ? 1 : 0, c: s.c, ms: (Math.max(0, s.n || 0) * 1000) / 60 / live.speed });
  };

  // Картинку ждём не дольше 6 с: склейка, которая не получается, не замораживает плеер. Анимацию с сервера — до её первого кадра
  // Ролики — тоже, но каждый ждёт первый кадр не дольше VID_LOAD
  // Врезку Spine — тоже, но при пропуске её не ждём: реплики уходят, холст догонит
  const settled = () => Promise.race([Promise.all([e.pending, e.vidPend, e.animPend, live.skip ? null : e.spinePend]), new Promise((done) => setTimeout(done, 6000))]);
  // Остановить голос: тот, что звучит, и голоса по кругу
  const hush = () => {
    if (e.voice) { e.voice.pause(); e.shots.delete(e.voice); e.voice.__job = null; e.voice = null; }
    e.blocked = null;
    for (const kind of Object.keys(e.want)) if (kind.startsWith('vloop')) stopLoop(kind, 0);
  };
  const apply = (s) => {
    if (s.k === 'pic') { halt(); if (s.i < 0) clearPic(); else show(s.i, s.box, s.mv); }
    else if (s.k === 'anim') startAnim(s);
    else if (s.k === 'gone') dim(s.d);
    else if (s.k === 'vid') applyVids(s.v);
    else if (s.k === 'spine' || s.k === 'l2d') {
      if (s.off) e.spine.delete(s.id); else e.spine.set(s.id, s);
      e.spinePend = ui.spine(new Map(e.spine), false);
    }
    else if (s.k === 'snd') {
      // Фонов больше, чем играем разом, — новый мог занять место другого
      if (LOOPED(s)) { e.want[slotOf(s)] = s; if (heard(e.want) === e.want) loop(slotOf(s)); else loopAll(); } else if (s.kind === 'me') jingle(s); else shot(s);
    } else if (s.k === 'stop') {
      const crowd = heard(e.want) !== e.want;
      if (s.kind === 'voice') hush(); else for (const slot of stopsOf(s, Object.keys(e.want))) stopLoop(slot, s.fade);
      if (crowd) loopAll();
    }
    else if (s.k === 'fx') { if (s.t === 'fade') fade(s); else ui.fx(s, live.speed); }
  };

  // Шаги до ближайшей реплики; пауза события — таймером (нажатие её пропускает)
  const go = (gen) => {
    if (gen !== e.gen) return;
    e.timer = 0;
    e.vtoken++;
    const steps = e.play;
    while (e.cursor < steps.length) {
      const at = e.cursor++;
      const s = steps[at];
      if (s.k === 'vwait') {
        const L = e.vids.get(s.s);
        if (!L || e.vbad.has(L.of)) continue;
        waitVideo(L, gen);
        return;
      }
      if (s.k === 'wait') {
        e.timer = setTimeout(() => go(gen), (Math.min(s.n / 60, MAX_WAIT) * 1000) / live.speed);
        return;
      }
      // Меню с пустыми другими вариантами («Смотреть? Да / Нет», сервер ставит e) — молча мимо, как будто его нет
      if (isQuiet(s)) continue;
      if (isStop(s)) {
        e.at = at;
        // Экран остался чёрным на много реплик подряд — возврат потерялся: светлеем сами
        if (e.dark && ++e.darkStops > DARK_STOPS) fade({ o: 0, n: 18 });
        // Полосу ещё тянут (quiet): вперёд не грузим — каждая склейка на сервере стоит сотни мс, а палец уйдёт дальше
        if (!e.quiet) ahead();
        // Реплику читаем, когда картинка встала: язык могли сменить, пока она грузилась (retext), и старый текст не вернётся
        settled().then(() => { if (gen === e.gen) { const no = e.stops.indexOf(at); e.shown = at; ui.setLine(e.play[at], no, no === e.jump, e.taken); } });
        return;
      }
      apply(s);
    }
    e.at = steps.length;
    settled().then(() => { if (gen === e.gen) ui.setEnd(); });
  };
  const run = (quiet = false) => { e.quiet = quiet; e.jump = -1; e.shown = -1; ui.clear(); go(++e.gen); };
  // Маршрут заново по выбранным вариантам: до выбора он тот же, после — ветка взятого варианта. Номера реплик, повторы
  // цикла и полоса — по нему. Где главный вариант закрыт («Без спойлеров»), по умолчанию идёт первый открытый
  const reroute = () => {
    e.picks = seedPicks(e.data.steps, e.picks, e.taken);
    e.play = cutAtShut(routeOf(e.data.steps, e.picks), e.taken);
    e.stops = e.play.map((s, i) => (isStop(s) ? i : -1)).filter((i) => i >= 0);
    // Повторы цикла: пары rep 1 … rep 0, могут вкладываться
    e.regions = [];
    const open = [];
    e.play.forEach((s, i) => { if (s.k === 'rep') { if (s.o) open.push(i); else if (open.length) e.regions.push([open.pop(), i]); } });
    ui.route(e.play);
  };
  const opened = (c, k) => e.taken.set(c, new Set(e.taken.get(c)).add(k));

  const api = {
    // to — с какой реплики открыть: { at — номер остановки или имя файла кадра, files — data.files } (openAtLock): поиск
    // по репликам открывает плеер сразу на найденной строке, и в ветке выбора тоже
    start(data, to0 = null) {
      // «Без спойлеров»: к находке в закрытой ветке не ведём — встаём на самом выборе. resume — сцену закрыли посреди: те же
      // выбранные варианты и та же реплика (viewResume.js)
      const to = to0?.resume ? { picks: new Map(to0.resume.picks), stop: to0.resume.stop } : openAtLock(data.steps, to0?.at, to0?.files);
      // Заново («Сначала», «К сути», другой язык): прежняя анимация, музыка, голос и затемнение не тянутся во вступление, прежняя
      // картинка не стоит над ним
      api.silence();
      e.want = {};
      e.pic = -1;
      e.picToken++;
      e.pending = null;
      e.gone = false;
      e.coming = false;
      stand(-1);
      veil(false);
      ui.fade({ o: 0, ms: 0 });
      if (e.data?.steps !== data.steps) e.parts = new Map();
      e.data = data;
      // Номера картинок — у этих данных свои: прежние адреса и отметки режима «это устройство» к ним не относятся
      e.urls = new Map();
      e.sizes = new Map();
      e.plain = new Set();
      e.animBad = new Set();
      e.picks = to?.picks || new Map();
      // Выбранные в прошлый раз варианты уже открыты: «Без спойлеров» второй раз нажимать не просит
      e.taken = new Map();
      if (to0?.resume) for (const [key, k] of to0.resume.picks) opened(menuOf(key), k);
      reroute();
      e.cursor = 0;
      e.loaded = new Set();
      e.bad = new Set();
      e.dark = false;
      e.darkStops = 0;
      e.dead = false;
      // Прежние слои Spine и Live2D (язык сменили, шаги не совпали — сцена с начала) убираем
      if (e.spine.size) ui.spine(new Map(), true);
      e.spine = new Map();
      e.spinePend = null;
      destroyVids();
      e.vbad = new Set();
      alphaOk().then((ok) => { if (ok && !e.alpha && !e.dead) { e.alpha = true; if (e.vidList.length) applyVids(e.vidList); } });
      animOff();
      if (to?.stop > 0) { api.seek(to.stop); return; }
      ahead();
      run();
    },
    // Язык текста сменили: шаги те же, а текст другой — подменяем его на месте, картинка, музыка, место и выбранные варианты
    // остаются. Шаги не совпали (сцену пересобрали) — сцена с начала
    retext(d) {
      const old = e.data;
      if (old && shapeOf(d.steps, true) === shapeOf(old.steps, true)) {
        e.data = { ...old, steps: d.steps, build: d.build };
        e.parts = new Map();
        reroute();
        if (e.shown === e.at && e.at < e.play.length) ui.setLine(e.play[e.at], e.stops.indexOf(e.at), undefined, e.taken);
        return;
      }
      api.silence();
      e.pic = -1;
      e.want = {};
      e.asked = new Set();
      e.queue = [];
      api.start(d);
    },
    // Дальше: пауза — пропустить; иначе следующая реплика
    next() {
      if (!e.data) return;
      // Паузу игры пропустили — и движение, которого она ждала: картинка на месте. Включили пропуск — то же
      if (e.timer || live.skip) ui.move(null);
      if (e.timer) {
        clearTimeout(e.timer);
        // Пауза внутри повторов цикла: одно нажатие — к концу самых внешних повторов; остаётся последняя картинка или
        // анимация и музыка, одиночные звуки и вспышки пропускаем
        const at = e.cursor - 1;
        const region = e.regions.filter(([from, to]) => from < at && at < to).sort((x, y) => x[0] - y[0])[0];
        if (region) {
          // Выбор внутри повторов не перепрыгиваем: проход мимо него — только вариантом
          let end = region[1];
          for (let j = e.cursor; j < region[1]; j++) if (isReal(e.play[j])) { end = j; break; }
          let pic = -1;
          let anim = -1;
          let gone = -1;
          for (let j = e.cursor; j < end; j++) {
            const s = e.play[j];
            if (s.k === 'pic') { pic = j; anim = -1; gone = -1; } else if (s.k === 'anim') anim = j; else if (s.k === 'gone') gone = j;
            else if ((s.k === 'snd' && LOOPED(s)) || s.k === 'stop') apply(s);
          }
          if (pic >= 0) apply({ ...e.play[pic], mv: null });
          if (anim >= 0) apply(e.play[anim]);
          if (gone >= 0) apply(e.play[gone]);
          e.cursor = end === region[1] ? end + 1 : end;
        }
        go(e.gen);
        return;
      }
      if (e.at >= e.play.length) return;
      // Мимо выбора проходят только вариантом (choose), как мимо окна выбора в игре: пробел, «дальше», колесо, нажатие на
      // картинку, «Авто» и пропуск на нём стоят. Выбор ещё не встал (ждёт картинку) — тоже не проскакиваем
      if (isReal(e.play[e.at])) return;
      run();
    },
    // Вариант k у выбора на экране: маршрут дальше — его ветка (до выбора маршрут тот же), и сцена идёт с неё
    choose(k) {
      const s = e.play[e.at];
      if (!isReal(s) || !playable(s, k) || e.shown !== e.at || e.timer) return false;
      if (partAt(s, k)) { hold(partAt(s, k), k); return true; }
      e.picks.set(keyOf(e.play, s), k);
      opened(s.c, k);
      reroute();
      e.cursor = e.at + 1;
      run();
      return true;
    },
    // Выбор на экране: какой вариант взят сейчас (подсветка) и какие уже брали в этом показе (точка у цифры)
    picked: (s) => pickOf(s, e.picks, keyOf(e.play, s)),
    // Выбранные варианты сейчас: [[выбор, вариант]] — место, с которого сцену откроют в следующий раз
    picksNow: () => [...e.picks],
    taken: (s) => e.taken.get(s.c) || new Set(),
    // Сцена кончится сразу после варианта k (пустая ветка в конце события): у кнопки тихая подпись
    endsAfter: (s, k) => !!e.data && endsAfter(e.data.steps, e.picks, s, k),
    // Назад — сразу на предыдущую реплику, тем же переходом, что и полоса: отрезок перед ней не проигрывается заново
    // (паузы события, вспышки, звуки). С первой реплики ветки — снова к выбору
    prev() {
      if (!e.data) return;
      // Молчаливый выбор перешагиваем: переход на него встал бы на ту же реплику (seek идёт от него вперёд)
      let k = (e.at >= e.play.length ? e.stops.length : e.stops.indexOf(e.at)) - 1;
      while (k > 0 && isQuiet(e.play[e.stops[k]])) k--;
      api.seek(k);
    },
    // Переход на реплику k (с нуля): всё, что было к ней, — сразу и без пауз (fold), затем она сама и её голос. quiet —
    // полосу ещё тянут: только картинка, тон и затемнение, без роликов, врезок, звука и подгрузки вперёд. Возвращает номер.
    // Номер — на текущем маршруте: вперёд через выбор — по взятому варианту, а где не выбирали — по главному
    seek(k, { quiet = false } = {}) {
      clearTimeout(e.peek);
      if (!e.data || !e.stops.length) return -1;
      k = Math.max(0, Math.min(e.stops.length - 1, k));
      // Молчаливый выбор — не строка: встаём на реплику после него, а если он последний — на реплику до него. Иначе go
      // перешагнул бы его к концу сцены, номер разошёлся бы с репликой, и полоса, которую тянули, так и осталась бы на нём
      while (k < e.stops.length - 1 && isQuiet(e.play[e.stops[k]])) k++;
      while (k > 0 && isQuiet(e.play[e.stops[k]])) k--;
      api.silence();
      // Подгрузка для прежнего места уже не нужна: очередь заново, «спрошенными» остаются кадры, что есть или летят
      e.queue = [];
      e.asked = new Set([...e.loaded, ...e.bad, ...e.flight]);
      const st = fold(e.play, e.stops[k], k > 0 ? e.stops[k - 1] + 1 : 0);
      e.pic = -1;
      e.want = st.want;
      const anim = quiet ? null : st.anim;
      if (st.pic >= 0) { show(st.pic, st.box); e.gone = st.gone; } else { e.pic = st.pic; stand(st.pic); veil(false); if (!anim) animOff(); }
      if (anim) startAnim(anim, st.once);
      if (!quiet) {
        // Врезки Spine и Live2D — какими были к этой реплике: прыжком, слой с тем же запуском играет дальше
        const had = e.spine.size > 0;
        e.spine = st.spine;
        e.spinePend = had || st.spine.size ? ui.spine(new Map(st.spine), true) : null;
        // Ролики — каким был список к этой реплике; начинаются с начала, а те, конца которых игра дождалась, стоят последним кадром
        destroyVids();
        if (st.vids.length) applyVids(st.vids);
        for (const slot of st.ends) {
          const L = e.vids.get(slot);
          if (!L) continue;
          L.v = { ...L.v, pause: true };
          const end = () => { L.el.pause(); if (Number.isFinite(L.el.duration)) L.el.currentTime = L.el.duration; };
          if (L.el.readyState >= 1) end(); else L.el.addEventListener('loadedmetadata', end, { once: true });
        }
      }
      // Затемнение — каким стояло к этой реплике, сразу, без перехода
      e.dark = !!st.dark;
      e.darkStops = 0;
      ui.fade(st.dark ? { o: 1, c: st.dark.c, ms: 0 } : { o: 0, ms: 0 });
      // Музыка с тем же файлом играет дальше с места (loop); голос этой реплики — с ней
      if (!quiet) { loopAll(); if (st.voice) shot(st.voice); }
      e.cursor = e.stops[k];
      run(quiet);
      if (!quiet) e.jump = k;
      return k;
    },
    // Полосу тянут: переход без звука — когда палец постоит PEEK_MS на одной строке
    peek(k) {
      clearTimeout(e.peek);
      e.peek = setTimeout(() => api.seek(k, { quiet: true }), PEEK_MS);
    },
    // Громкость и скрытие (H) поменялись: музыка играет или молчит, одиночные звуки при молчании обрываем
    refresh() {
      if (!audible()) { cutShots(); for (const el of e.chans?.anim || []) el.pause(); }
      loopAll();
      for (const L of e.vids.values()) hear(L);
      // Вернули (H): анимация идёт дальше с того кадра, где встала
      const a = e.anim;
      if (a?.dev) {
        a.speed = live.speed;
        a.p.setSpeed(live.speed);
        if (live.hidden) a.p.pause(); else if (!a.one && !a.done) a.p.play();
      } else if (a && !a.timer && a.next >= 0 && !live.hidden) frame(a, a.next);
    },
    // Нажатие человека — повод запустить то, что браузер не дал запустить сам
    // Ролик, который браузер остановил (экономия заряда) или оставил без звука, тоже пробуем запустить
    resume() {
      wake();
      if (audible()) loopAll();
      // Голос реплики на экране, которому браузер отказал без касания, — сейчас. true — касание ушло на него, реплика стоит
      const b = e.blocked;
      e.blocked = null;
      if (b && b.at === e.at && e.shown === e.at && audible() && !live.skip) { shot(b.s); return true; }
      for (const L of e.vids.values()) {
        hear(L);
        if (L.el.paused && !L.el.ended && !L.v.pause) L.el.play().catch(() => {});
      }
      return false;
    },
    silence() {
      clearTimeout(e.timer);
      e.timer = 0;
      for (const stop of e.fades) stop();
      e.fades.clear();
      e.fading = {};
      cutShots();
      e.blocked = null;
      for (const el of Object.values(e.loops)) el.pause();
      ui.move(null);
      halt();
    },
    dispose() {
      clearTimeout(e.peek);
      e.gen++;
      e.dead = true;
      e.queue = [];
      // Картинки, которые устройство ещё качает и склеивает (до 6 сразу), больше никому не нужны
      e.stop?.abort();
      e.stop = null;
      api.silence();
      destroyVids();
      for (const q of e.pre) { q.el.removeAttribute('src'); q.el.load(); }
      e.pre = [];
      // Дорожки отпускаем только здесь: в окне они живут всё время и меняют лишь файл (по кругу играют дорожки того же набора, loopEl)
      for (const el of Object.values(e.chans || {}).flat()) el.pause();
      leaveChans(e.chans);
      e.loops = {};
      e.want = {};
      e.chans = null;
    },
    // Дорожки сцены, что закрылась в эту же отрисовку: сразу, пока их не отпустили
    adopt() { e.chans ||= takeChans(); },
    // Две картинки анимации поверх неподвижной и рамка для роликов: окно вешает их сюда
    attach(cur, old, box, canvas) { e.cur = cur; e.old = old; e.box = box; e.canvas = canvas; },
    // Адрес картинки i для окна: тот, которым она открылась (blob: устройства или сервера); ещё не открывалась — на устройстве '',
    // иначе адрес сервера
    picUrl: (i) => e.urls.get(i) || (live.dev ? '' : imageUrl(game, e.data.files[i])),
    again,
    voice: () => e.voice,
    spineMap: () => new Map(e.spine),
    // Сцена стоит на паузе события или ждёт конец ролика (next() их пропускает), а не грузит картинку реплики
    pausing: () => !!e.timer,
  };
  return api;
}

// Отпечаток места «продолжить». У сцены в другом виде героини его присылает сервер — с основного сценария: картинок у видов бывает разное
// число, и место пропало бы от смены вида
const placeSig = (d) => (Number.isInteger(d.sig) ? d.sig : sigOf(shapeOf(d.steps)));

// n — номер сцены у альбома со сценами-гостями (album.scenes); у остальных 0. title — название строки списка (вкладки
// «Сцены» и «Диалоги»); onNext — «Смотреть подряд»: после конца сцены — следующая из списка, а не закрытие;
// at0 — с какой реплики открыть (номер с нуля); fromText — её текст (поиск по репликам): если галерею с тех пор
// пересобрали и номера сдвинулись, плеер встаёт на ближайшую реплику с этим текстом; lang0 — язык, на котором её нашли
// (только на этот раз: выбор языка игры не запоминается); atFile — открыть там, где впервые виден этот кадр (поиск по
// картинкам). gist — строка о сцене от «Назвать сцены» (sceneTitles.js): с названием вверху, пока идёт первая реплика.
// fromLine — где реплика в игре («m5e1:4», «Открыть сцену» у строки «Кто есть кто»): сервер сам находит её остановку в сцене (ответ at),
// at0 тогда — только запас. Без явного места (at0, fromText, fromLine, atFile) сцена открывается там, где её закрыли в прошлый раз, с теми
// же выбранными вариантами (viewResume.js), и рядом кнопка «Сначала»; fresh — всегда с начала («Смотреть подряд»: каждая сцена целиком). «Без спойлеров» у выборов — как у самой игры: общий выбор или замок этой игры (gameLocked)
const SceneView = ({ game, t, album, n = 0, at0 = 0, fromText = '', fromLine = '', atFile = '', lang0 = '', title = '', gist = '', speed, hidden, auto0 = false, onAuto = null, pickRandom = false, fresh = false, look = null, onNext = null, onClose }) => {
  const s = t.scene;
  // of — ответ сцены, что уже на экране: её длинные ветки и другой язык просим в том же виде героини (look). Иначе сервер взял бы нынешний, а
  // его за это время могли сменить на другом устройстве — номера картинок и шаги были бы от разных видов. look — вид, который человек только
  // что выбрал над списком, а сервер ещё не записал (GameGallery): первую сцену просим сразу в нём
  const sceneUrl = (pick, first = false, part = 0, of = null) => `/api/gallery/${encodeURIComponent(game.id)}/scene?key=${encodeURIComponent(album.key)}&n=${n}&ui=${encodeURIComponent(t.lang_id)}${gameLocked(game.id) ? '&nospoil=1' : ''}${pick ? `&lang=${encodeURIComponent(pick)}` : ''}${first && fromLine ? `&line=${encodeURIComponent(fromLine)}&at=${at0}` : ''}${first && atFile ? `&f=${encodeURIComponent(atFile)}` : ''}${of?.look || look ? `&look=${encodeURIComponent(Object.entries(of?.look || look).map((x) => x.join(':')).join(','))}` : ''}${part ? `&part=${part}&build=${encodeURIComponent(of.build)}` : ''}`;
  const rootRef = useRef(null);
  const [data, setData] = useState(null);       // { files, steps }; false — не открылось
  const [pic, setPic] = useState(-1);
  const [picBox, setPicBox] = useState(null);   // прямоугольник экрана игры, который занимает показанная картинка (шаг pic, box)
  // Врезки Spine: компонент грузим, только когда у сцены есть наборы. null — ещё грузится, false — файл не открылся (реплики
  // идут без врезок). hold.wait — кто ждёт холст, пока он не встал
  const [Spine, setSpine] = useState(null);
  const [L2D, setL2D] = useState(null);         // то же для моделей Live2D (SceneLive2D)
  const makeHold = () => ({
    handle: null, failed: false, wait: [],
    bind(h) { this.handle = h; },
    fail() { this.failed = true; },
    release() { for (const done of this.wait.splice(0)) done(); },
    sync(map, jump) { return this.handle ? this.handle.sync(map, jump) : this.failed ? Promise.resolve() : new Promise((done) => this.wait.push(done)); },
    warm(i) { this.handle?.warm(i); },
  });
  const [hold] = useState(makeHold);
  const [holdL2d] = useState(makeHold);
  const spineRef = useRef(null);
  const l2dRef = useRef(null);
  // { step, no, jump, at } — реплика или выбор на экране; jump — встали переходом, at — когда встала (Enter на выборе — не
  // раньше CHOICE_GUARD)
  const [line, setLine] = useState(null);
  const [roll, setRoll] = useState({ line: null, k: -1 });   // случайный вариант на выборе (pickRandom)
  const [play, setPlay] = useState([]);         // маршрут двигателя (шаги по выбранным вариантам): полоса и номера реплик — по нему
  const [pos, setPos] = useState(0);            // номер последней показанной реплики: полоса не прыгает в начало между репликами
  // Полоса реплик: строка под пальцем, пока тянут (её текст сразу виден целиком); держится и после того, как отпустили, пока
  // не встанет реплика перехода — рамка не мигает пустой, пока грузится картинка. null — не тянут
  const [drag, setDrag] = useState(null);
  const [ended, setEnded] = useState(false);
  const [typed, setTyped] = useState(0);
  const [auto, setAuto] = useState(() => auto0 || readSceneAuto());
  useEffect(() => { onAuto?.(auto); writeSceneAuto(auto); }, [auto]); // eslint-disable-line react-hooks/exhaustive-deps
  const [pace, setPace] = useState(readAutoPace);
  // Пропуск: пока держат Ctrl (как в играх) или включён кнопкой (на телефоне Ctrl нет)
  const [skipHeld, setSkipHeld] = useState(false);
  // Ctrl держат — пропуск, но не сразу: Ctrl + колесо увеличивает картинку, и реплики за это время уйти не должны. Пропуск встаёт
  // через CTRL_HOLD_MS удержания без колеса; колесо с Ctrl снимает его и не даёт встать до отпускания Ctrl
  const ctrlHold = useRef({ timer: 0, wheel: false });
  const ctrlOff = () => { const h = ctrlHold.current; clearTimeout(h.timer); h.timer = 0; h.wheel = false; setSkipHeld(false); };
  const [skipOn, setSkipOn] = useState(false);
  const skip = skipHeld || skipOn;
  const [noText, setNoText] = useState(false);
  const [textWhole, setTextWhole] = useState(readSceneWhole); // «Текст сразу»: реплика без печати по буквам, одно нажатие — одна реплика
  const [sound, setSound] = useState(readSceneSound);
  const [langs, setLangs] = useState(null);     // варианты языка текста этой сцены (от двух) или null
  const [lang, setLang] = useState('');         // выбранный код (у оригинала — его настоящий код)
  const asked = useRef(0);                      // номер последнего запроса: ответ на прежний не нужен
  const langAsked = useRef('');                 // с каким языком спрошены шаги на экране: длинные ветки берём с тем же
  const [branch, setBranch] = useState(null);   // взятая длинная ветка: { k — вариант, why — 'load', 'net' или 'gone' }
  const [attempt, setAttempt] = useState(0);    // «Повторить» после «Сцена не открылась»: запрос сцены заново
  // Где стояли, когда ветки не стало: сцена, взятая заново, — с того же места, как бы её ни открыли («Смотреть подряд», поиск, кадр)
  const stay = useRef(null);
  const [back, setBack] = useState(0);          // сцену открыли не с начала, а с этой реплики (номер с нуля): «Сначала» убирает её
  // Эффекты экрана: вспышка и тряска — разовые (n — новый номер, чтобы та же вспышка подряд сыграла снова)
  const [flash, setFlash] = useState(null);
  const [shake, setShake] = useState(null);
  const [gone, setGone] = useState({ on: false, now: false });   // картинка приглушена (шаг gone); now — сразу, без хода; ms — за сколько в игре
  const [moves, setMoves] = useState([]);       // движения картинки над готовым кадром (SceneMove): верхнее — самое раннее
  const moved = (n) => setMoves((l) => l.filter((x) => x.n !== n));
  const [dark, setDark] = useState(null);       // затемнение: { o — прозрачность, c — цвет, ms — переход }
  const [animOn, setAnimOn] = useState(false);  // поверх неподвижной картинки идёт анимация
  const [vidOn, setVidOn] = useState(false);    // на экране есть ролик: строка «CG с реплики» не нужна
  const stageRef = useRef(null);
  const screenRef = useRef(null);               // рамка экрана игры: в неё двигатель кладёт ролики
  const animRef = useRef(null);
  const oldRef = useRef(null);
  // «Меньше движения»: реплика появляется целиком, без тряски, вспышки и хода увеличения. Анимацию CG не трогает
  const still = reducedMotion();
  // Что двигателю знать о текущем окне: звук, скорость, скрытие (H) — он живёт вне React и читает это при каждом звуке
  // dev — картинки и анимации готовит это устройство (Настройки, galleryDevice.js); выбор — на всё время окна
  const [live] = useState(() => ({ sound, speed, hidden, dev: deviceOn() }));
  useDeviceViewer(live.dev);
  const canvasRef = useRef(null);
  const [picGone, setPicGone] = useState({ why: '', n: 0 });   // картинка на экране не пришла и почему; n — сколько раз просили «Ещё раз»
  const [, setPicSeen] = useState(-1);          // картинка открылась (режим «это устройство»): её адрес теперь известен окну
  useEffect(() => { Object.assign(live, { sound, speed: skip ? speed * SKIP_SPEED : speed, hidden, skip, rand: pickRandom, part: (p, of) => loadPart(sceneUrl(langAsked.current, false, p, of)) }); });
  const [eng] = useState(() => createEngine(game.id, live, {
    setPic: (i, box) => { setPic(i); setPicBox(box || null); },
    gone: (on, now = false, ms = 0) => setGone((g) => (g.on === on ? g : { on, now, ms })),
    // Новое движение снимает прежний ход (картинка одна), а растворения идут каждое до своего конца. null — снять всё. Та же картинка
    // едет дальше — в том же слое (key): тряска в игре — ходы по 2–5 кадров, и заводить на каждый новую картинку телефону тяжело
    move: (m) => setMoves((l) => {
      if (!m) return l.length ? [] : l;
      const same = m.mv.at && l.find((x) => x.mv.at && x.src === m.src);
      return [{ ...m, key: same ? same.key : m.n }, ...l.filter((x) => !x.mv.at)];
    }),
    picReady: (i) => { if (live.dev) setPicSeen(i); },
    // redone — повтор по «Ещё раз»: новый номер — новая загрузка у картинки на экране
    picLost: (why, redone) => setPicGone((x) => (redone || x.why !== (why || '') ? { why: why || '', n: x.n + (redone ? 1 : 0) } : x)),
    // Слои двух видов лежат в одном списке двигателя; каждый холст получает свои. Пустой список холсту, которого нет, не нужен
    spine: (map, jump) => Promise.all([[hold, 'spine'], [holdL2d, 'l2d']].map(([h, k]) => {
      const part = new Map([...map].filter(([, x]) => x.k === k));
      return part.size || h.handle ? h.sync(part, jump) : Promise.resolve();
    })),
    warm: (i) => hold.warm(i),
    warmL2d: (i) => holdL2d.warm(i),
    anim: (on) => { setAnimOn(on); if (on) setMoves((l) => (l.length ? [] : l)); },
    vidOn: setVidOn,
    fade: setDark,
    // jumped — перешли на эту реплику (полоса, «назад»): она уже прочитана, встаёт целиком
    setLine: (step, no, jumped, taken) => {
      if (jumped) setDrag(null);
      setEnded(false);
      setTyped(jumped ? Infinity : 0);
      const now = { step, no, jump: !!jumped, at: performance.now() };
      setLine(now);
      // «Вперемешку» (pickRandom): на выборе подсвечен случайный открытый вариант, его и берёт отсчёт «Авто». Переход назад — как был
      if (live.rand && !jumped && isReal(step)) {
        const open = step.o.map((_, k) => k).filter((k) => playable(step, k) && !isLocked(step, k, taken?.get(step.c)));
        setRoll({ line: now, k: open.length ? open[Math.floor(Math.random() * open.length)] : -1 });
      }
      setPos(no);
    },
    route: setPlay,
    branch: setBranch,
    // Шагов стало больше (длинная ветка встала на место): кто считает по всем шагам сцены, считает заново
    grown: () => setData((d) => (d ? { ...d } : d)),
    setEnd: () => { setLine(null); setEnded(true); },
    clear: () => { setLine(null); setEnded(false); setBranch(null); },
    // Тон экрана (223) не накладываем: в MV и MZ он висит на карте (_baseSprite), а картинки рисуются мимо него — сцена
    // с тоном −255 в игре видна, а здесь была бы чёрной. Комнату под фигурой сервер кладёт в кадр уже со своим тоном
    fx: (s, speed) => {
      const ms = (Math.max(0, s.n || 0) * 1000) / 60 / speed;
      if (s.t === 'flash') setFlash((f) => ({ c: s.c, ms: Math.max(ms, 50), n: (f?.n || 0) + 1 }));
      else if (s.t === 'shake') setShake((f) => ({ p: s.p, s: s.s, a: Number(s.a) || 0, ms: Math.max(ms, 50), n: (f?.n || 0) + 1 }));
    },
  }));

  useEffect(() => {
    let alive = true;
    const my = ++asked.current;
    eng.adopt();
    const pick = lang0 || readSceneLang(game.id);
    fetch(sceneUrl(pick, true))
      .then((r) => (r.ok ? r.json() : null))
      .then(async (d) => {
        if (!alive) return;
        if (!d?.steps?.length) { setData(false); return; }
        // Закрыли посреди — продолжаем с той реплики; шаги с тех пор пересобрали (отпечаток не тот) — с начала
        const sig = placeSig(d);
        const was = stay.current || (!fresh && !atFile && !fromLine && !fromText && !at0 ? readSceneAt(game.id, album.key, n, album.ev, sig) : null);
        const spot = was && was.sig === sig && was.stop > 0 ? was : null;
        // Место назвал сервер (d.at): реплика из «Кто есть кто» или кадр, которого в этом виде героини нет, — на его месте стоит другой
        const at = Number.isInteger(d.at) ? d.at : atFile || at0;
        // Место лежит в длинной ветке — сначала загружаем её. Сети нет — «Сцена не открылась» и «Ещё раз»; ветки больше нет — встанем на выборе
        for (const p of partsFor(d, { at, picks: new Map(spot?.picks) })) {
          try { putPart(d.steps, p, await loadPart(sceneUrl(pick, false, p, d))); } catch (err) { if (err.why !== 'gone') throw err; }
          if (!alive) return;
        }
        langAsked.current = pick;
        stay.current = null;
        setLangs(d.langs || null); setLang(d.lang || ''); setData(d);
        if (spot) { setBack(spot.stop); eng.start(d, { resume: spot.once ? { ...spot, picks: [...everyTime(d.steps, new Map(spot.picks))] } : spot }); }
        else eng.start(d, { at: typeof at === 'string' || Number.isInteger(d.at) ? at : stopOf(d.steps, at, fromText), files: d.files });
      })
      .catch(() => { if (alive) setData(false); });
    return () => { alive = false; asked.current = my + 1; eng.dispose(); };
  }, [game.id, album.key, n, attempt]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { eng.attach(animRef.current, oldRef.current, screenRef.current, canvasRef.current); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Файл врезок — отдельным куском, и только если они есть. Не открылся (заблокирован, сеть) — сцена играет без них
  const wantSpine = !!data?.spines?.length;
  useEffect(() => {
    if (!wantSpine) return undefined;
    let alive = true;
    import('./SceneSpine').then((m) => { if (alive) setSpine(() => m.default); }, () => { if (alive) setSpine(false); });
    return () => { alive = false; };
  }, [wantSpine]);
  const wantL2d = !!data?.l2ds?.length;
  useEffect(() => {
    if (!wantL2d) return undefined;
    let alive = true;
    import('./SceneLive2D').then((m) => { if (alive) setL2D(() => m.default); }, () => { if (alive) setL2D(false); });
    return () => { alive = false; };
  }, [wantL2d]);
  // Холст встал (или не будет): реплики, что ждали его, идут дальше
  useEffect(() => {
    if (Spine === null) return;
    hold.bind(spineRef.current);
    if (Spine === false) hold.fail();
    Promise.resolve(Spine && spineRef.current?.ready?.()).then(() => hold.release());
  }, [Spine]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (L2D === null) return;
    holdL2d.bind(l2dRef.current);
    if (L2D === false) holdL2d.fail();
    Promise.resolve(L2D && l2dRef.current?.ready?.()).then(() => holdL2d.release());
  }, [L2D]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { eng.refresh(); }, [sound, hidden, speed]); // eslint-disable-line react-hooks/exhaustive-deps

  // Выбрали язык текста: запоминаем для игры и берём те же шаги с новым текстом. Не вышло — язык в списке прежний
  const codeOf = (o) => (o.orig ? 'orig' : o.code);
  const choose = (value) => {
    const before = lang;
    const my = ++asked.current;
    setLang(langs.find((o) => codeOf(o) === value)?.code || before);
    fetch(sceneUrl(value, false, 0, data))
      .then((r) => (r.ok ? r.json() : null))
      .then(async (d) => {
        if (my !== asked.current) return;
        if (!d?.steps?.length) { setLang(before); return; }
        // Загруженные длинные ветки — тоже на новом языке, иначе шаги не совпадут и сцена пойдёт с начала. Пока грузим, может встать на место
        // ещё одна — проверяем заново. Не вышло — остаёмся на прежнем языке
        for (let p; (p = partsIn(data.steps).find((x) => x <= (d.parts?.length || 0) && !partsIn(d.steps).includes(x)));) {
          const list = await loadPart(sceneUrl(value, false, p, d));
          if (my !== asked.current) return;
          putPart(d.steps, p, list);
        }
        langAsked.current = value;
        writeSceneLang(game.id, value);
        eng.retext(d);
        setData(d);
        setLangs(d.langs || null);
        setLang(d.lang || '');
      })
      .catch(() => { if (my === asked.current) setLang(before); });
  };

  const text = line?.step.k === 'say' ? Array.from(line.step.text) : [];
  // Реплика печатается; «меньше движения», пропуск и «Текст сразу» — сразу целиком
  const whole = still || skip || textWhole;
  const typing = text.length > 0 && !whole && typed < text.length;
  useEffect(() => {
    if (!line || line.step.k !== 'say' || still || !typing) return undefined;
    const timer = setInterval(() => setTyped((n) => Math.min(text.length, n + Math.max(1, Math.round(TYPE_CPS / 20)))), 50);
    return () => clearInterval(timer);
  }, [line, typing]); // eslint-disable-line react-hooks/exhaustive-deps

  // Тряска как в игре: размах — сила, ход туда и обратно — 80 кадров игры / скорость, направление — угол из сценария (sceneShake)
  useEffect(() => {
    const el = stageRef.current;
    if (!shake || still || !el?.animate) return undefined;
    const d = Math.min(24, shake.p * 2.5);
    const cycle = Math.max(60, 1333 / Math.max(1, shake.s));
    const can = !!window.CSS?.supports?.('translate', '1px');
    const at = (v) => shakeAt(v, shake.a, can);
    const a = el.animate([at(0), at(d), at(-d), at(0)], { duration: cycle, iterations: Math.max(1, Math.round(shake.ms / cycle)) });
    return () => a.cancel();
  }, [shake]); // eslint-disable-line react-hooks/exhaustive-deps

  // Крупная картинка. Увеличивается весь экран сцены — картинка, анимация, ролики, Spine и Live2D вместе (useZoom из
  // просмотра галереи): двумя пальцами, Ctrl + колесом (щипок тачпада), «+» и «−», кнопкой «Заполнить». Увеличение держится,
  // пока идут реплики этой сцены. Края — по кадру на экране (картинка, кадр анимации, иначе экран игры), а не по полям вокруг
  const picRef = useRef(null);
  const [picNat, setPicNat] = useState(null);   // { i, w, h } — настоящий размер показанной картинки (номер i)
  const contentOf = (el) => {
    const img = picRef.current;
    if (img?.naturalWidth) return containIn(el, img.naturalWidth, img.naturalHeight);
    const a = animRef.current;
    if (a?.getAttribute('src') && a.naturalWidth) return containIn(el, a.naturalWidth, a.naturalHeight);
    const cv = canvasRef.current;
    if (cv?.hasAttribute('data-on') && cv.width) return containIn(el, cv.width, cv.height);
    const sc = screenRef.current;
    return sc?.offsetWidth ? { x: sc.offsetLeft, y: sc.offsetTop, w: sc.offsetWidth, h: sc.offsetHeight } : null;
  };
  const sceneKey = `${game.id}\n${album.key}\n${n}`;
  const zoom = useZoom(sceneKey, rootRef, { target: stageRef, content: contentOf, wheel: 'ctrl', keys: false });
  // Размер экрана сцены: «Заполнить» есть, только если кадр оставляет поля сверху и снизу (телефон стоя)
  const [stageSize, setStageSize] = useState(null);
  useEffect(() => {
    const el = stageRef.current;
    if (!el || !window.ResizeObserver) return undefined;
    const ro = new ResizeObserver(() => setStageSize({ w: el.offsetWidth, h: el.offsetHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const nat = picNat?.i === pic && pic >= 0 ? picNat : data?.screen?.w ? data.screen : null;
  const fillGain = fillBy(stageSize, nat);
  // «Заполнить»: кадр во всю высоту, лицом посередине (лица — из разбора картинок, data.faces); лиц у кадра нет — при первом
  // нажатии середина кадра, дальше — где смотрели: соседние кадры сцены обычно тот же рисунок. fillS — масштаб, который оно
  // поставило: человек увеличил сам по-другому — дальше кадр по лицу не ведём. Включено для этой сцены (ключ): следующая
  // сцена открывается целиком, как и после щипка
  const [fillKey, setFillKey] = useState('');
  const fill = fillKey === sceneKey;
  const setFill = (on) => setFillKey(on ? sceneKey : '');
  const fillS = useRef(0);
  const doFill = (first) => {
    const el = stageRef.current;
    const img = picRef.current;
    const c = el && contentOf(el);
    // Кадр и так во всю высоту (повернули телефон) — целиком, а «Заполнить» ждёт, пока поля вернутся
    const plan = fillPlan({ W: el?.offsetWidth, H: el?.offsetHeight, c, faces: data?.faces?.[pic], nw: img?.naturalWidth, first, zoomed: zoom.zoomed, cur: zoom });
    if (!plan) return false;
    fillS.current = plan.keep;
    zoom.place(plan.s, plan.x, plan.y);
    return true;
  };
  useEffect(() => { if (fill && Math.abs(zoom.scale - fillS.current) > 0.01) setFill(false); }, [zoom.scale]); // eslint-disable-line react-hooks/exhaustive-deps
  // Новый кадр или другой размер окна (повернули телефон): «Заполнить» — заново, своё увеличение — снова в краях
  useEffect(() => { if (fill) doFill(false); else if (zoom.zoomed) zoom.refit(); }, [pic, picNat, stageSize]); // eslint-disable-line react-hooks/exhaustive-deps
  // Ход увеличения по кнопке и клавише — коротко и только как ответ человеку; «меньше движения» — сразу
  const [glide, setGlide] = useState(false);
  const glideT = useRef(0);
  const glideNow = () => {
    if (still) return;
    setGlide(true);
    clearTimeout(glideT.current);
    glideT.current = setTimeout(() => setGlide(false), GLIDE_MS + 50);
  };
  useEffect(() => () => clearTimeout(glideT.current), []);
  const toggleFill = () => {
    glideNow();
    if (zoom.zoomed) { setFill(false); zoom.reset(); } else if (doFill(true)) setFill(true);
  };
  // Клавиши «+» и «−» — вокруг середины экрана
  const zoomBy = (f) => {
    const r = rootRef.current?.getBoundingClientRect();
    if (!r) return;
    glideNow();
    zoom.by(f, r.left + r.width / 2, r.top + r.height / 2);
  };
  // iPhone увеличивает страницу щипком и мимо touch-action: внутри сцены щипок — наш
  useEffect(() => {
    const root = rootRef.current;
    const stop = (e) => e.preventDefault();
    root.addEventListener('gesturestart', stop);
    root.addEventListener('gesturechange', stop);
    return () => { root.removeEventListener('gesturestart', stop); root.removeEventListener('gesturechange', stop); };
  }, []);

  // Во весь экран (F) — всё окно сцены с репликой и панелью. Только где браузер умеет так с элементом: у iPhone этого нет,
  // там крупная картинка — «Заполнить». Закрыли сцену — экран обычный
  const canFull = !!(document.fullscreenEnabled && document.documentElement.requestFullscreen);
  const [full, setFull] = useState(false);
  useEffect(() => {
    const root = rootRef.current;
    const on = () => setFull(!!root && document.fullscreenElement === root);
    document.addEventListener('fullscreenchange', on);
    return () => {
      document.removeEventListener('fullscreenchange', on);
      if (root && document.fullscreenElement === root) document.exitFullscreen?.().catch(() => {});
    };
  }, []);
  const toggleFull = () => {
    if (!canFull) return;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else rootRef.current?.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {});
  };

  // Панель и полоса реплик у крупной картинки (увеличено или во весь экран) и у телефона лёжа гаснут через 3 с без касаний —
  // реплика остаётся. Касание их места (низ экрана; у телефона лёжа рамка опускается, и там язычок) возвращает их и ничего
  // не нажимает; касание картинки листает, как всегда, и панель не зовёт: читать крупную картинку можно без панели. Мышь —
  // движением, клавиатура — Tab. Пока над панелью мышь, в ней фокус, открыт её список или «⋯» — не гаснет; идёт пропуск — тоже: на
  // панели видно, почему реплики летят, и чем их остановить
  const land = useMedia(PHONE_LAND);
  const big = zoom.zoomed || full || land;
  const bigRef = useRef(false);
  useEffect(() => { bigRef.current = big; });
  const [barOff, setBarOff] = useState(false);
  const bar = useRef({ timer: 0, hover: false });
  const hideLater = () => {
    clearTimeout(bar.current.timer);
    const hide = () => {
      const el = rootRef.current?.querySelector('.scene-bar');
      const busy = bar.current.hover || document.querySelector('.scene-pick') || el?.querySelector('[aria-expanded="true"], .scene-skip') || el?.contains(document.activeElement);
      if (busy) bar.current.timer = setTimeout(hide, BAR_IDLE_MS); else setBarOff(true);
    };
    bar.current.timer = setTimeout(hide, BAR_IDLE_MS);
  };
  const showBar = () => { if (!bigRef.current) return; setBarOff(false); hideLater(); };
  // Крупная картинка кончилась — панель снова на месте и больше не гаснет
  useEffect(() => {
    if (!big) return undefined;
    hideLater();
    const b = bar.current;
    return () => { clearTimeout(b.timer); setBarOff(false); };
  }, [big]);
  // Касание, что вернуло панель, ничего не нажимает: его щелчок ловим на всём окне — под пальцем к тому времени может встать сама
  // панель (телефон лёжа: пока её нет, рамка реплики опущена). Ловим до отпускания пальца и чуть после. Ни отпускания, ни
  // щелчка не пришло — ловим не дольше 1,5 с: следующий настоящий щелчок по окну не съедаем
  const swallowClick = () => {
    let timer = 0;
    const done = () => { clearTimeout(timer); window.removeEventListener('click', stop, true); window.removeEventListener('pointerup', up, true); window.removeEventListener('pointercancel', up, true); };
    const stop = (ev) => { ev.stopPropagation(); ev.preventDefault(); done(); };
    const up = () => { clearTimeout(timer); timer = setTimeout(done, 400); };
    window.addEventListener('click', stop, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
    timer = setTimeout(done, 1500);
  };
  const barGuard = {
    onPointerDownCapture: (e) => {
      if (!barOff) { if (big) hideLater(); return; }
      e.stopPropagation();
      e.preventDefault();
      swallowClick();
      showBar();
    },
    onFocusCapture: () => showBar(),
    onPointerEnter: (e) => { if (e.pointerType === 'mouse') bar.current.hover = true; },
    onPointerLeave: () => { bar.current.hover = false; },
  };

  // Экран не гаснет, пока открыта сцена (keepAwake.js); «Авто» листает само — это смотрят, а не отошли. Скрытая сцена стоит — не в счёт
  const awakeBusy = useRef(false);
  useEffect(() => { awakeBusy.current = auto && !ended && !hidden; });
  // Звука сцены нет (выключен или сцена скрыта) — ролик «экран не гаснет» не трогает музыку других приложений
  const awakeQuiet = useRef(!sound || !!hidden);
  const awake = useRef(null);
  useEffect(() => {
    const release = keepAwake({ busy: () => awakeBusy.current, quiet: () => awakeQuiet.current });
    awake.current = release;
    return release;
  }, []);
  useEffect(() => { awakeQuiet.current = !sound || !!hidden; awake.current?.sync(); }, [sound, hidden]);

  // Сердечко кадра на экране (P): в «Избранное» уходит файл, который показан сейчас, — тем же PUT /api/favorites, что у галерей.
  // Склейка из слоёв может не пройти проверку сервера (кадра нет в оглавлении): тогда значок для этого кадра прячем, без ошибки
  const [favSet, setFavSet] = useState(null);
  const [noFav, setNoFav] = useState(() => new Set());
  useEffect(() => {
    let alive = true;
    fetch(`/api/favorites?game=${encodeURIComponent(game.id)}`).then((r) => (r.ok ? r.json() : []))
      .then((list) => { if (alive) setFavSet(new Set((Array.isArray(list) ? list : []).map((x) => x.file))); }, () => {});
    return () => { alive = false; };
  }, [game.id]);
  const favFile = data && pic >= 0 && !noFav.has(data.files[pic]) ? data.files[pic] || '' : '';
  const faved = !!favFile && !!favSet?.has(favFile);
  const toggleFav = async () => {
    if (!favFile || !favSet) return;
    const file = favFile;
    const on = !faved;
    const r = await saveFav(t, on, { game: game.id, file, kind: 'cg' }, { quiet: on ? [400] : [] });
    if (r.status === 400 && on) { setNoFav((s) => new Set(s).add(file)); return; }
    if (!r.ok) return;
    setFavSet((s) => { const n = new Set(s); if (on) n.add(file); else n.delete(file); return n; });
  };

  const next = () => {
    // Сцена грузится заново или не открылась, а в двигателе ещё прежняя: не листаем её под надписью
    if (!data) return;
    // Касание ушло на голос реплики, которому браузер отказал без касания (iPhone): реплика стоит, пока он звучит
    if (eng.resume()) return;
    if (ended) { (onNext || onClose)(); return; }
    // Полосу отпустили, а реплика перехода ещё не встала (ждёт картинку): на экране строка полосы целиком — дальше от неё.
    // Сам drag тогда не сбросился бы: реплика после нажатия приходит уже не как переход (jumped)
    if (drag !== null) { setDrag(null); eng.next(); return; }
    if (typing) { setTyped(text.length); return; }
    eng.next();
  };
  const prev = () => { if (!data) return; eng.resume(); eng.prev(); };
  // На месте нажатой кнопки ряда только что встала другая («Пропуск» → «Авто» и обратно)
  const [swapped, setSwapped] = useState(false);
  useEffect(() => {
    if (!swapped) return undefined;
    const timer = setTimeout(() => setSwapped(false), SWAP_GUARD);
    return () => clearTimeout(timer);
  }, [swapped]);
  // Полоса реплик. Тянут: текст строки под пальцем — сразу из шагов (без сети), картинка — через 150 мс покоя (каждая новая
  // склейка — работа сервера, быстрый проход по сцене запустил бы десятки). Отпустили — переход со звуком и голосом строки.
  // Реплики — по маршруту: после другого варианта их число меняется; выборы с кнопками — золотые засечки на полосе
  const stops = useMemo(() => play.map((x, i) => (isStop(x) ? i : -1)).filter((i) => i >= 0), [play]);
  const marks = useMemo(() => stops.map((j, no) => (isReal(play[j]) ? no : -1)).filter((no) => no >= 0), [play, stops]);
  // Где остановились — запоминаем на каждой реплике: закрыть сцену можно чем угодно (Esc, «назад», родитель). Дошли до последней
  // реплики или до конца — сцена досмотрена, в следующий раз с начала
  useEffect(() => {
    if (!data || (!line && !ended)) return;
    // Последняя реплика маршрута — выбор, чья длинная ветка ещё не загружена: это не конец сцены
    const more = !!line && partAt(line.step, eng.picked(line.step)) > 0;
    if (ended || (pos >= stops.length - 1 && !more)) forgetSceneAt(game.id, album.key, n, album.ev);
    else if (pos > 0) writeSceneAt(game.id, album.key, n, { stop: pos, picks: eng.picksNow(), sig: placeSig(data) }, album.ev);
  }, [line, ended]); // eslint-disable-line react-hooks/exhaustive-deps
  // «Сначала»: с первой реплики, выбранные варианты забыты; запоминать начнём заново
  const fromStart = () => { eng.resume(); forgetSceneAt(game.id, album.key, n, album.ev); setBack(0); eng.start(data); };
  const scrub = (v) => {
    const k = Math.round(v);
    if (k === drag) return;
    setDrag(k);
    eng.peek(k);
  };
  const commit = (v) => {
    const k = Math.round(v);
    setDrag(k);
    eng.seek(k);
  };
  const flipSound = () => setSound((v) => { writeSceneSound(!v); return !v; });
  const flipSkip = () => { setSwapped(true); if (skipOn) setTyped(Infinity); setSkipOn(!skipOn); };
  const flipWhole = () => { setTyped(Infinity); setTextWhole((v) => { writeSceneWhole(!v); return !v; }); };
  // Язык по кругу (L): по выбранному в списке, а не по пришедшему — быстрые нажатия идут друг за другом
  const nextLang = () => {
    const at = langs.findIndex((o) => o.code === lang);
    choose(codeOf(langs[(at + 1) % langs.length]));
  };

  // Выбор с кнопками (SceneChoice) на экране: нажимается, пока не тянут полосу, сцена не скрыта (H) и загружена
  const choiceOn = !!data && !!line && isReal(line.step) && drag === null && !hidden;
  // Подсвеченный вариант: наведение мышью, фокус и ↑/↓ переносят его. По умолчанию — взятый в этом показе (вернулись к
  // выбору назад), иначе главный. Помнится для реплики на экране (line): встал выбор заново — снова по умолчанию
  const [litAt, setLitAt] = useState({ line: null, k: -1 });
  const lit = line && isReal(line.step) ? (litAt.line === line ? litAt.k : roll.line === line && roll.k >= 0 ? roll.k : eng.picked(line.step)) : -1;
  // «Взведённый» закрытый вариант (armed, ниже) живёт, пока подсветка на нём: ушла на другой — снова два нажатия
  const [armed, setArmed] = useState({ line: null, k: -1 });
  const setLit = (k) => { setLitAt({ line, k }); setArmed((a) => (a.k === k ? a : { line: null, k: -1 })); };
  // «Без спойлеров»: закрытый вариант (его не выбирали в игре) открывается вторым нажатием на него — клик, касание, цифра или
  // Enter; первое только меняет подпись. Открытый в этом показе вариант дальше не закрывается (eng.taken)
  const lockedNow = (k) => !!line && isReal(line.step) && isLocked(line.step, k, eng.taken(line.step));
  const pick = (k) => {
    if (lockedNow(k) && !(armed.line === line && armed.k === k)) { setLit(k); setArmed({ line, k }); return; }
    eng.resume();
    eng.choose(k);
  };
  // ↑/↓ — по играбельным вариантам по кругу, как курсор окна выбора в игре
  const moveLit = (d) => {
    const s = line.step;
    const n = s.o.length;
    for (let j = 1; j <= n; j++) {
      const k = (((lit + d * j) % n) + n) % n;
      if (playable(s, k)) { setLit(k); return; }
    }
  };
  // Открыто «⋯» (menu) или его список: «Авто» и отсчёт выбора ждут — на телефоне лист закрывает реплику и варианты, и они ушли бы непрочитанными
  const [menu, setMenu] = useState(false);
  const [list, setList] = useState('');   // список, открытый строкой «⋯»: 'pace', 'lang' или ''
  // Языков у сцены не стало (сервер ответил без них) — списка на экране нет, закрываем и его: иначе «Авто» ждал бы вечно
  if (list === 'lang' && !langs) setList('');
  const inMenu = menu || !!list;
  // Отсчёт в очереди: «Смотреть подряд» (onAuto приходит только в очереди) с «Авто» — выбор ждёт CHOICE_MS × темп, по нижнему
  // краю подсвеченной кнопки идёт золотая полоска, потом вариант берётся сам: очередь не встаёт на каждом выборе. Любое
  // касание, клавиша или мышь над кнопками останавливают отсчёт (held — на каком выборе), и выбор ждёт человека. На выбор
  // встали переходом (назад, полоса) — человек здесь сам, отсчёта нет; пропуск на выборе стоит
  const [held, setHeld] = useState(null);
  const countMs = onAuto && auto && !skip && !inMenu && choiceOn && !line.jump && !lockedNow(lit) && !(held?.no === line.no && held?.c === line.step.c) ? CHOICE_MS * pace : 0;
  useEffect(() => {
    if (!countMs) return undefined;
    const timer = setTimeout(() => pick(lit), countMs);
    return () => clearTimeout(timer);
  }, [countMs, line, lit]); // eslint-disable-line react-hooks/exhaustive-deps
  const stopCount = () => { if (countMs) setHeld({ no: line.no, c: line.step.c }); };
  // Колесо слушает эффект без зависимостей: берёт свежий stopCount отсюда
  const stopCountRef = useRef(stopCount);
  useEffect(() => { stopCountRef.current = stopCount; });

  // Авто: после голоса (если он играет) или через время по длине реплики — как авто-текст в игре; темп (pace) человек
  // выбирает сам. Пока идёт пропуск, листает он. На выборе с кнопками «Авто» ждёт человека (в очереди — отсчёт выше)
  const waiting = !!line && !typing;
  useEffect(() => {
    // Полосу тянут — стоит: реплика под пальцем ещё не выбрана
    // Скрыли (H) — тоже стоит: реплика ушла бы непрочитанной, а голос оборван (refresh) и своего конца не пришлёт
    if (!auto || hidden || skip || !waiting || inMenu || drag !== null || isReal(line.step)) return undefined;
    const voice = eng.voice();
    if (voice && !voice.paused && !voice.ended) {
      let timer = 0;
      const after = () => { timer = setTimeout(() => eng.next(), (700 * pace) / speed); };
      voice.addEventListener('ended', after);
      voice.addEventListener('error', after);
      return () => { clearTimeout(timer); voice.removeEventListener('ended', after); voice.removeEventListener('error', after); };
    }
    const len = line.step.k === 'say' ? text.length : 20;
    const timer = setTimeout(() => eng.next(), (Math.max(1500, Math.min(9000, 1000 + len * 60)) * pace) / speed);
    return () => clearTimeout(timer);
    // sound: выключили звук — голоса, конца которого ждали, больше нет: дальше по времени
  }, [auto, hidden, skip, waiting, inMenu, line, pace, drag, sound]); // eslint-disable-line react-hooks/exhaustive-deps

  // «Смотреть подряд» с «Авто»: в конце сцены следующая открывается сама после короткой паузы (как выбор в очереди берётся сам).
  // Касание в паузе открывает её сразу, «назад» и выключенное «Авто» паузу снимают; пропуск на конце стоит, как и был
  useEffect(() => {
    if (!onAuto || !onNext || !auto || hidden || !ended || skip || inMenu) return undefined;
    const timer = setTimeout(onNext, (1500 * pace) / speed);
    return () => clearTimeout(timer);
  }, [auto, hidden, ended, skip, inMenu, pace]); // eslint-disable-line react-hooks/exhaustive-deps

  // Пропуск: реплика сразу целиком и через такт (SKIP_MS) следующая; между репликами паузу события и конец ролика не ждём,
  // а картинку реплики — ждём: иначе реплики уходили бы невидимыми. На конце сцены встаёт: дальше — нажатием, как в «Авто».
  // Такт идёт и без реплики на экране (после next() её нет, пока не встала следующая), поэтому реплику берём из ref
  const lineRef = useRef(null);
  useEffect(() => { lineRef.current = line; }, [line]);
  useEffect(() => {
    if (!skip || ended || drag !== null) return undefined;
    // Ctrl — не жест для браузера: музыку и ролики, которые он не дал запустить, пробуем сейчас
    eng.resume();
    let seen = null;
    const timer = setInterval(() => {
      const l = lineRef.current;
      if (l ? l === seen : eng.pausing()) eng.next();
      seen = l;
    }, SKIP_MS);
    return () => clearInterval(timer);
  }, [skip, ended, drag]); // eslint-disable-line react-hooks/exhaustive-deps

  // Клавиши: пробел, Enter, → — дальше; ← и Backspace — назад (Backspace — как перемотка в игре); A — авто, V — без текста,
  // M — звук; Ctrl держать — пропуск (как в игре); «+», «−» и «0» — крупная картинка, как в просмотре галереи; F — во весь экран.
  // На выборе с кнопками: 1–9 — вариант, Enter — подсвеченный, ↑/↓ — подсветка; пробел и → его не проходят
  useEffect(() => {
    const onKey = (e) => {
      stopCount();
      if (e.key === 'Control') {
        const h = ctrlHold.current;
        // Новое нажатие — колесо прошлого (или щипок тачпада, он шлёт колесо с ctrlKey без самой клавиши) не в счёт
        if (!e.repeat) h.wheel = false;
        if (!h.timer && !h.wheel) h.timer = setTimeout(() => { h.timer = 0; if (!h.wheel) setSkipHeld(true); }, CTRL_HOLD_MS);
        return;
      }
      // Клавиша без Ctrl — значит, его отпустили, а keyup не пришёл (меню по Ctrl+клику на Mac): пропуск встаёт
      if (!e.ctrlKey) ctrlOff();
      // Открыт список панели или «⋯»: стрелки, пробел и Enter — им, где бы ни был фокус (Safari не ставит его на нажатую строку).
      // На самой кнопке «⋯» пробел и Enter открывают меню: другой клавиши у него нет
      const inEl = e.target instanceof Element ? e.target : null;
      if (LIST_KEYS.has(e.key) && (inEl?.closest('.scene-pick') || menuOpen(rootRef.current))) return;
      if ([' ', 'Enter'].includes(e.key) && inEl?.closest('.viewer-more-btn')) return;
      // «Ещё раз» под «Сцена не открылась» и у ветки, которая не пришла: Enter и пробел нажимают его, а не берут вариант
      if ((!data || branch) && inEl?.closest('.scene-note, .gallery-view-note') && [' ', 'Enter'].includes(e.key)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      // Буквы — по коду клавиши: на русской раскладке «A» приходит как «ф»
      const k = e.key.toLowerCase();
      // Выбор: цифры — тоже по коду (любая раскладка и цифровой блок). Enter не берёт вариант в первые CHOICE_GUARD мс и
      // повтором зажатой клавиши: кто листал реплики Enter, выбор не проскочит; цифры повтором тоже не жмутся
      const digit = /^(?:Digit|Numpad)([1-9])$/.exec(e.code);
      if (choiceOn && (digit || k === 'enter' || k === 'arrowup' || k === 'arrowdown') && !inEl?.closest('input, textarea, [contenteditable="true"]')) {
        if (digit) { if (!e.repeat) pick(Number(digit[1]) - 1); }
        else if (k === 'enter') { if (!e.repeat && performance.now() - line.at >= CHOICE_GUARD) pick(lit); }
        else moveLit(k === 'arrowup' ? -1 : 1);
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (k === ' ' || k === 'enter' || k === 'arrowright') { if (!e.repeat) next(); }
      else if (k === 'arrowleft' || k === 'backspace') prev();
      else if (e.code === 'KeyA') setAuto((v) => !v);
      else if (e.code === 'KeyV') setNoText((v) => !v);
      else if (e.code === 'KeyP' && favFile && favSet) { if (!e.repeat) toggleFav(); }
      else if (e.code === 'KeyM') flipSound();
      // Пока открыт список языков, L его не трогает: иначе текст сменился бы, а строка в списке осталась старой
      else if (e.code === 'KeyL' && langs && data) { if (!e.repeat && !document.querySelector('.scene-pick')) nextLang(); }
      // Поле ввода (поиск в списке) — его знаки, а не увеличение
      else if (inEl?.closest('input, textarea, [contenteditable="true"]')) return;
      else if (e.key === '+' || e.key === '=') zoomBy(1.25);
      else if (e.key === '-') zoomBy(0.8);
      else if (e.key === '0') { glideNow(); setFill(false); zoom.reset(); }
      else if (e.code === 'KeyF' && canFull) { if (!e.repeat) toggleFull(); }
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  });
  // Ctrl отпустили — пропуск встаёт, а реплика на экране остаётся целиком, не печатается заново с середины; окно ушло из
  // фокуса или вкладку спрятали с зажатым Ctrl (Ctrl+Tab) — отпускания не будет, встаёт тоже
  useEffect(() => {
    const onUp = (e) => {
      // Пробел на кнопке выбора листает реплику (keydown выше); отпускание не должно «нажать» её: пробел выбор не проходит
      if (e.key === ' ' && e.target instanceof Element && e.target.closest('.scene-choose')) e.preventDefault();
      if (e.key === 'Control') { ctrlOff(); setTyped(Infinity); } };
    const onBlur = () => ctrlOff();
    const hold = ctrlHold.current;
    document.addEventListener('keyup', onUp, true);
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onBlur);
    return () => {
      clearTimeout(hold.timer);
      document.removeEventListener('keyup', onUp, true); window.removeEventListener('blur', onBlur); document.removeEventListener('visibilitychange', onBlur);
    };
  }, []);
  useLayer(rootRef, onClose, { focus: 'self' });

  // Колесо — как в визуальных новеллах: вниз — дальше, вверх — назад (конец сцены колесо не закрывает). Тачпад после
  // толчка шлёт ещё десятки событий с затухающим шагом — это один шаг, а не десять: в одном жесте следующий шаг — не раньше
  // WHEEL_MS и только если прокрутка не затухает (шаг растёт или это ровные щелчки мыши). Ctrl + колесо и щипок тачпада —
  // масштаб, вбок — не листание; пока открыт список панели или «⋯», колесо — ему
  const wheel = useRef({ at: 0, dir: 0, d: 0, sum: 0, stepped: false, step: -Infinity });
  const wheelAct = useRef(null);
  useEffect(() => { wheelAct.current = (dir) => { if (dir < 0) prev(); else if (!ended) next(); }; });
  useEffect(() => {
    const root = rootRef.current;
    const onWheel = (e) => {
      // Ctrl + колесо — увеличение (useZoom): пропуск по Ctrl не включается, а включённый им — встаёт
      if (e.ctrlKey) {
        const h = ctrlHold.current;
        h.wheel = true;
        clearTimeout(h.timer);
        h.timer = 0;
        setSkipHeld(false);
        return;
      }
      if (e.metaKey || e.altKey || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      if (document.querySelector('.scene-pick') || menuOpen(root)) return;
      e.preventDefault();
      stopCountRef.current();
      const w = wheel.current;
      const now = performance.now();
      const d = Math.abs(e.deltaY) * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
      const dir = Math.sign(e.deltaY);
      if (now - w.at > WHEEL_GAP || dir !== w.dir) { w.sum = 0; w.stepped = false; w.d = 0; }
      const grows = d > w.d || (d === w.d && d >= WHEEL_NOTCH);
      w.at = now;
      w.dir = dir;
      w.d = d;
      w.sum += d;
      if (now - w.step < WHEEL_MS || (w.stepped ? !grows : w.sum < WHEEL_MIN)) return;
      w.stepped = true;
      w.step = now;
      wheelAct.current(dir);
    };
    root.addEventListener('wheel', onWheel, { passive: false });
    return () => root.removeEventListener('wheel', onWheel);
  }, []);
  // Правая кнопка мыши — картинка без текста (то же, что V), ещё раз — текст обратно. На панели и от долгого касания пальцем (Android
  // шлёт его же) — обычное меню браузера. Мимо открытого списка или «⋯» — только закрывает их, как левая: было ли что закрывать,
  // запоминаем раньше их самих (window), к contextmenu они уже закрыты
  const pointer = useRef('mouse');
  const overMenu = useRef(false);
  useEffect(() => {
    const down = () => { overMenu.current = !!document.querySelector('.scene-pick') || menuOpen(rootRef.current); };
    window.addEventListener('pointerdown', down, true);
    return () => window.removeEventListener('pointerdown', down, true);
  }, []);
  const onContext = (e) => {
    if (pointer.current === 'touch' || e.target.closest?.('.scene-bar, .scene-seek, .scene-choose')) return;
    e.preventDefault();
    if (!overMenu.current) setNoText((v) => !v);
  };

  const tool = (fn) => (e) => { e.stopPropagation(); e.currentTarget.blur(); eng.resume(); fn(); };
  // Скрытие (H) — как «паника»: текст прячется вместе с картинкой
  const showText = !noText && !hidden;
  // Реплик на маршруте — для полосы; доля языка (o.n) сервер считает по верхнему списку, без веток
  const total = stops.length;
  const topTotal = data ? data.steps.filter(isStop).length : 0;
  const origLang = langs?.find((o) => o.orig)?.code;
  const textLang = lang && lang !== origLang ? lang : undefined;
  // Название варианта: язык его же буквами; оригинал и перевод Mimikin помечены, неполный — долей реплик сцены
  const cap = (x) => x.charAt(0).toUpperCase() + x.slice(1);
  // Только язык — так он стоит справа в строке «⋯»; пометки — в самом списке
  const langName = (o) => (o.code === 'orig' ? cap(s.original) : languageTitle(o.code, o.code));
  const langLabel = (o) => {
    const name = langName(o);
    const mark = o.orig ? (o.code === 'orig' ? '' : `, ${s.original}`) : o.mt ? `, ${s.mt}` : '';
    const part = !o.orig && topTotal && o.n / topTotal < 0.9 ? `, ${new Intl.NumberFormat(t.lang_id, { style: 'percent' }).format(o.n / topTotal)}` : '';
    return name + mark + part;
  };
  // Пока тянут полосу, в рамке — строка под пальцем, целиком; иначе — реплика двигателя, как печатается
  const dragLine = drag !== null && stops[drag] !== undefined ? { step: play[stops[drag]], no: drag } : null;
  const shown = dragLine || line;
  const shownText = dragLine ? (dragLine.step.k === 'say' ? Array.from(dragLine.step.text) : []) : text;
  const cut = dragLine || whole ? shownText.length : typed;
  const at = drag ?? (ended ? total - 1 : pos);
  // Начало сцены до первой CG: чёрный экран, тихая строка «CG с реплики N» и «К картинке» — тусклый первый кадр
  // на десятки реплик казался зависшей картинкой. cgAt — номер реплики, с которой видна первая картинка маршрута (кадр, анимация,
  // ролик, врезка); с первой реплики или CG нет вовсе — −1. На полосе реплик там золотая засечка. CG встала — поверх неё ничего
  const cgAt = useMemo(() => {
    const j = play.findIndex((x) => (x.k === 'pic' && x.i >= 0) || x.k === 'anim' || (x.k === 'vid' && x.v?.length > 0) || ((x.k === 'spine' || x.k === 'l2d') && !x.off));
    const no = j < 0 ? -1 : stops.findIndex((i) => i > j && !isQuiet(play[i]));
    return no > 0 ? no : -1;
  }, [play, stops]);
  const introOn = cgAt > 0 && !!data && !hidden && !ended && at < cgAt && pic < 0 && !animOn && !vidOn;
  const toCg = () => { setDrag(cgAt); eng.seek(cgAt); };
  // Все шаги вместе с ветками: врезке Spine нужно знать, какие анимации набора вообще бывают в сцене
  const every = useMemo(() => (data ? allSteps(data.steps) : []), [data]);
  // Выбор с кнопками: строка вопроса — реплика перед ним на маршруте; у варианта, после которого сцена кончается, — подпись
  const choice = shown && isReal(shown.step) ? shown.step : null;
  const before = choice && shown.no > 0 ? play[stops[shown.no - 1]] : null;
  const branchLost = !!choice && !hidden && !!branch && branch.why !== 'load';
  const ends = useMemo(() => (choice ? choice.o.map((_, k) => playable(choice, k) && eng.endsAfter(choice, k)) : []), [choice, play]); // eslint-disable-line react-hooks/exhaustive-deps
  // Выбор без кнопок — списком; молчаливый (isQuiet) не показываем: на него встают только полосой, пока её тянут
  const plain = showText && !choice && shown?.step.k === 'choice' && !isQuiet(shown.step) ? shown.step : null;
  const took = plain && plain.i >= 0 && !isLocked(plain, plain.i) ? plain.i : -1;
  const name = tidyTitle(title || album.scenes?.[n]?.t || '') || s.title;

  // Кнопки под сценой: один ряд, остальное строками «⋯» (ViewerMore), клавиши те же. На виду —
  // то, что нажимают в каждой сцене; «Без текста» открывает картинку и не запоминается, а звук ставят один раз. small — телефон стоя и
  // лёжа: там звук, «Заполнить» и весь экран — тоже под «⋯»
  const barPhone = useMedia(BAR_PHONE);
  const small = barPhone || land;
  const heart = !!favFile && !!favSet;
  const langNow = langs && (langs.find((o) => o.code === lang) || langs[0]);
  const moreBtn = useRef(null);
  const closeList = useCallback(() => setList(''), []);
  // Телефон стоя: слово у «Пропуска» стоит, пока ряд помещается целиком, иначе остаётся значок. Меряем сам ряд, а не считаем буквы:
  // ширина слов зависит от языка и размера шрифта
  const rowRef = useRef(null);
  const rowW = stageSize?.w;
  useLayoutEffect(() => {
    const el = rowRef.current;
    el.removeAttribute('data-tight');
    if (el.scrollWidth > el.clientWidth) el.setAttribute('data-tight', '');
  }, [rowW, small, skip, heart, t.lang_id]);
  const barItems = [
    back > 0 && { key: 'restart', group: 0, icon: IconToStart, label: s.restart, attrs: tipOf(s.restart, `${s.restart_hint}.`) },
    small && { key: 'sound', group: 0, icon: sound ? IconSound : IconMute, label: s.sound, checked: sound, keep: true },
    { key: 'skip', group: 0, icon: IconSkip, label: s.skip, checked: skip, hint: 'Ctrl', attrs: tipOf(s.skip, `${s.skip_hint}.`) },
    (fillGain >= FILL_MIN || zoom.zoomed) && { key: 'fill', group: 0, icon: IconFillHeight, label: s.fill, checked: zoom.zoomed, attrs: tipOf(s.fill, `${s.fill_hint}.`) },
    // Телефону стоя крупная картинка — «Заполнить»; но кто повернул его уже во весь экран, выходит отсюда же
    small && canFull && (land || full) && { key: 'full', group: 0, icon: IconExpand, label: full ? s.full_off : s.full_on },
    { key: 'whole', group: 1, icon: IconTextNow, label: s.whole, checked: textWhole, keep: true, attrs: tipOf(s.whole, `${s.whole_hint}.`) },
    { key: 'pace', group: 1, icon: IconHourglass, label: s.pace_row, value: s.paces[AUTO_PACES.indexOf(pace)], attrs: { ...tipOf(s.pace_row, `${s.pace}.`), 'aria-haspopup': 'dialog' } },
    langs && { key: 'lang', group: 1, icon: IconTranslate, label: s.lang, value: langName(langNow), hint: 'L', attrs: { 'aria-haspopup': 'dialog' } },
  ].filter(Boolean);
  const barAct = (key) => {
    eng.resume();
    if (key === 'restart') fromStart();
    else if (key === 'sound') flipSound();
    else if (key === 'skip') flipSkip();
    else if (key === 'fill') toggleFill();
    else if (key === 'full') toggleFull();
    else if (key === 'whole') flipWhole();
    else setList(key);
  };
  const textBtn = <button type="button" className="gallery-play" aria-pressed={noText} aria-label={s.no_text} onClick={tool(() => setNoText((v) => !v))} {...tipOf(s.no_text, t.feel.tip.s_no_text, { key: 'V' })}><IconTalkOff />{!small && ` ${s.no_text}`}</button>;
  return (
    <div ref={rootRef} className="scene" role="dialog" aria-modal="true" aria-label={name} tabIndex={-1}
      onClick={() => { if (!zoom.moved()) next(); }} onContextMenu={onContext}
      onPointerDown={(e) => { pointer.current = e.pointerType; stopCount(); if (!e.ctrlKey) setSkipHeld(false); if (!e.target.closest?.(OWN_TOUCH)) zoom.props.onPointerDown(e); }}
      onPointerMove={(e) => { zoom.props.onPointerMove(e); if (e.pointerType === 'mouse') showBar(); }}
      onPointerUp={zoom.props.onPointerUp} onPointerCancel={zoom.props.onPointerCancel}>
      {/* Тряска — сцена целиком, вспышка — поверх; без них, если человек просил меньше движения */}
      <div ref={stageRef} className={`scene-stage${animOn ? ' animating' : ''}`}
        style={{ ...zoom.props.style, ...(glide ? { transition: `transform ${GLIDE_MS}ms ease-out` } : {}) }}>
        {data && pic >= 0 && <img key={picGone.n} ref={picRef} className="scene-pic" src={eng.picUrl(pic) || undefined} alt="" draggable={false}
          // Не открылась — без значка «битой картинки» под строкой (gallery.css); следующая встаёт в тот же img
          onError={(e) => e.currentTarget.classList.add('pic-lost')}
          onLoad={(e) => { e.currentTarget.classList.remove('pic-lost'); setPicNat({ i: pic, w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight }); }} />}
        {moves.map((m) => <SceneMove key={m.key} m={m} onEnd={moved} />)}
        {/* Анимация: два слоя, кадры им пишет двигатель (src — не из React); второй держит прежний кадр, пока он гаснет */}
        <img ref={animRef} className="scene-pic scene-anim" alt="" draggable={false} />
        <img ref={oldRef} className="scene-pic scene-anim" alt="" draggable={false} />
        {/* Анимация на холсте плеера устройства (режим «это устройство»): виден, пока на нём кадр (data-on ставит двигатель) */}
        <canvas ref={canvasRef} className="scene-pic scene-anim scene-canvas" width={0} height={0} />
        {/* Рамка экрана игры: ролики кладёт двигатель (положение в долях рамки), поверх картинок */}
        {/* Врезка Spine: один холст поверх картинок, под роликами; место — по картинке на экране игры */}
        {wantSpine && Spine && <Spine ref={spineRef} game={game} spines={data.spines} steps={every} screen={data.screen} rect={pic >= 0 ? picBox || [0, 0, data.screen?.w || 816, data.screen?.h || 624] : null} speed={skip ? speed * SKIP_SPEED : speed} initial={() => new Map([...eng.spineMap()].filter(([, x]) => x.k === 'spine'))} />}
        {/* Модели Live2D: свой холст рядом; место — по картинке на экране игры, а без картинки — по экрану игры */}
        {wantL2d && L2D && <L2D ref={l2dRef} game={game} l2ds={data.l2ds} screen={data.screen} rect={pic >= 0 ? picBox || [0, 0, data.screen?.w || 816, data.screen?.h || 624] : null} speed={skip ? speed * SKIP_SPEED : speed} initial={() => new Map([...eng.spineMap()].filter(([, x]) => x.k === 'l2d'))} />}
        <div ref={screenRef} className="scene-screen" style={{ '--sw': data?.screen?.w || 816, '--sh': data?.screen?.h || 624 }} />
      </div>
      {/* Игра картинку убрала: чёрный слой над ней (не filter: на iPhone он тормозит) и под вспышкой, затемнением и текстом */}
      <div className="scene-gone" style={{ opacity: gone.on ? GONE_DIM : 0, transition: gone.on && !gone.now && !still ? `opacity ${gone.ms || GONE_MS}ms ${gone.ms ? 'linear' : 'ease'}` : 'none' }} />
      {flash && !still && <div key={flash.n} className="scene-flash" style={{ backgroundColor: `rgb(${flash.c.slice(0, 3).join(',')})`, '--flash': Math.min(1, (flash.c[3] ?? 255) / 255), animationDuration: `${flash.ms}ms` }} />}
      {/* Затемнение — над картинкой и вспышкой, под текстом: реплики под чёрным читаются */}
      <div className="scene-fade" style={{ opacity: dark?.o ?? 0, transition: `opacity ${dark?.ms ?? 0}ms linear`, ...(dark?.c ? { backgroundColor: `rgb(${dark.c.slice(0, 3).join(',')})` } : {}) }} />
      {gist && showText && data && pos === 0 && !ended && drag === null && (
        <div className="scene-head"><b>{tidyTitle(title)}</b><span>{gist}</span></div>
      )}
      {/* До первой CG — чёрный экран и посередине тихая строка с кнопкой; касание мимо кнопки листает, как всегда */}
      {introOn && (
        <div className="scene-intro" data-testid="scene-intro">
          <p>{s.cg_at(cgAt + 1)}</p>
          <button type="button" className="gallery-play" onClick={tool(toCg)}>{s.to_cg}</button>
        </div>
      )}
      {/* Взятая ветка не пришла: «Ещё раз» просит её снова; ветки больше нет (галерею пересобрали) — сцену заново, с той же реплики */}
      {branchLost ? <PictureNote t={t} why={branch.why} text={branch.why === 'gone' ? s.branch_gone : s.branch_net} high
        onAgain={() => {
          if (branch.why !== 'gone') { eng.choose(branch.k); return; }
          stay.current = { stop: pos, picks: eng.picksNow(), sig: placeSig(data) };
          setBranch(null); setData(null); setAttempt((x) => x + 1);
        }} />
        : data && pic >= 0 && !animOn && <PictureNote t={t} why={picGone.why} onAgain={() => eng.again()} mid high={!!choice && !hidden} />}
      {data === null && <div className="scene-wait"><MimicLoader size={64} col>{s.loading}</MimicLoader></div>}
      {data === false && (
        <div className="scene-note">
          <p>{s.failed}</p>
          <button type="button" className="gallery-play" onClick={tool(() => { setData(null); setAttempt((x) => x + 1); })}>{t.retry}</button>
        </div>
      )}
      {/* Рамка и панель — одним столбцом снизу: панель не закрывает реплику */}
      <div className={`scene-ui${barOff ? ' bar-off' : ''}${land ? ' land' : ''}${data ? '' : ' wait'}`} inert={!data || undefined}>
      {showText && shown?.step.k === 'say' && (
        <div className="scene-box" data-testid="scene-box">
          {shown.step.who && <div className="scene-who">{shown.step.who}</div>}
          <p className="scene-text" lang={textLang}>{shownText.slice(0, cut).join('')}<span className="scene-rest">{shownText.slice(cut).join('')}</span></p>
        </div>
      )}
      {/* Выбор с вариантами-кнопками — на месте рамки реплики, как окно выбора в игре. Без текста (V) он остаётся, иначе дальше
          не пройти, но бледнее; скрытие (H) прячет и его */}
      {choice && !hidden && (
        <SceneChoice s={s} step={choice} lang={textLang} question={before?.k === 'say' ? before : null}
          lit={dragLine ? eng.picked(choice) : lit} taken={eng.taken(choice)} ends={ends} armed={armed.line === line ? armed.k : -1} faint={noText} count={countMs} loading={branch?.why === 'load' ? branch.k : -1}
          onLit={setLit} onPick={(k) => { if (choiceOn) pick(k); }} onHold={stopCount} />
      )}
      {/* Список вариантов без веток — простым текстом, не кнопками — нажать нечего; вариант, по которому идёт сцена,
          отмечен, и тихая строка говорит почему. Закрытый (не выбирали в игре) вариант «взятым» не помечаем */}
      {plain && (
        <div className="scene-box" data-testid="scene-box">
          <ul className="scene-choices" lang={textLang}>
            {plain.o.map((o, i) => <li key={i} className={i === took ? 'taken' : undefined} aria-current={i === took || undefined}>{optionName(o, i, s)}</li>)}
          </ul>
          {took >= 0 && <p className="scene-choices-why">{s.choice_went}</p>}
        </div>
      )}
      {showText && ended && !dragLine && <div className="scene-box"><p className="scene-text scene-end">{s.end}</p></div>}
      {/* Полоса реплик — своей строкой над панелью, шириной с рамку; номер строки и сколько их — по краям. Касание полосы
          не листает сцену (корень листает по нажатию). У сцены из одной реплики полосы нет: идти некуда */}
      {total >= 2 && (
        <div className="scene-seek" onClick={(e) => e.stopPropagation()} {...barGuard}>
          <span className="seek-time cur">{at + 1}</span>
          <SeekLine value={at} max={total - 1} step={1} label={s.seek} valueText={s.seek_at(at + 1, total)} onSeek={scrub} onCommit={commit} marks={marks} cue={cgAt > 0 ? cgAt : null} />
          <span className="seek-time">{total}</span>
        </div>
      )}
      {/* Кнопки одним рядом (.bar-btns, как в просмотре картинок): слева — чем листать, за чертой — постоянные места */}
      <div className="scene-bar" onClick={(e) => e.stopPropagation()} {...barGuard}>
        <div ref={rowRef} className="bar-btns">
          <div className="step-pair">
            <button type="button" className="gallery-play" onClick={tool(prev)} aria-label={s.prev} data-tip={`${s.prev} (key ←)`}><IconChevronLeft /></button>
            <button type="button" className="gallery-play" onClick={tool(next)} aria-label={s.next} data-tip={`${s.next}, ${s.next_choice} (key →)`}><IconChevronRight /></button>
          </div>
          {/* Пока идёт пропуск, листает он, а «Авто» ждёт: на его месте горит «Пропуск», и одно нажатие его снимает. Без key: это та же
              кнопка, и фокус клавиатуры с неё не слетает, когда пропуск держат на Ctrl */}
          {skip
            ? <button type="button" className="gallery-play scene-skip" aria-pressed aria-label={s.skip} onClick={tool(flipSkip)} {...tipOf(s.skip, `${s.skip_hint}.`, { key: 'Ctrl' })}><IconSkip /><span className="bar-word">{s.skip}</span></button>
            : <button type="button" className="gallery-play" aria-pressed={auto} onClick={tool(() => { if (!swapped) setAuto((v) => !v); })} {...tipOf(s.auto, `${s.auto_hint}.`, { key: 'A' })}>{auto ? <IconPause /> : <IconPlay />} {s.auto}</button>}
          {!small && textBtn}
          <span className="bar-gap" aria-hidden="true" />
          {/* Телефон: «Без текста» — на постоянном месте справа: видно, почему нет реплик и чем их вернуть */}
          {small && textBtn}
          {!small && (
            <button type="button" className="gallery-play" aria-pressed={sound} onClick={tool(flipSound)} aria-label={sound ? s.sound_off : s.sound_on} data-tip={`${sound ? s.sound_off : s.sound_on} (key M)`}>
              {sound ? <IconSound /> : <IconMute />}
            </button>
          )}
          {heart && (
            <button type="button" className={`gallery-play gallery-fav${faved ? ' on' : ''}`} aria-pressed={faved} onClick={tool(toggleFav)} aria-label={faved ? t.favs_remove : t.favs_add} data-tip={`${faved ? t.favs_remove : t.favs_add} (key P)`}>
              {faved ? <IconHeart /> : <IconHeartLine />}
            </button>
          )}
          {!small && canFull && (
            <button type="button" className="gallery-play" aria-pressed={full} onClick={(e) => { e.stopPropagation(); e.currentTarget.blur(); toggleFull(); }} aria-label={full ? s.full_off : s.full_on} data-tip={`${full ? s.full_off : s.full_on} (key F)`}><IconExpand /></button>
          )}
          <ViewerMore t={t} items={barItems} onPick={barAct} title={name} btnRef={moreBtn} onOpen={setMenu} />
        </div>
        {/* Темп и язык — списком от «⋯»: сразу видно все варианты, и на соседний не идут по кругу */}
        {list === 'pace' && <ScenePick title={s.pace} current={pace} anchor={moreBtn} list={AUTO_PACES.map((v, i) => ({ t: s.paces[i], n: v }))}
          onPick={(v) => { setList(''); setPace(v); writeAutoPace(v); }} onClose={closeList} />}
        {list === 'lang' && langs && <ScenePick title={s.lang} current={codeOf(langNow)} anchor={moreBtn} list={langs.map((o) => ({ t: langLabel(o), n: codeOf(o) }))}
          onPick={(v) => { setList(''); choose(v); }} onClose={closeList} />}
      </div>
      {/* Телефон лёжа, панели нет: рамка реплики опущена к краю, под ней язычок — его касание возвращает панель и полосу */}
      {land && barOff && <button type="button" className="scene-handle" aria-label={s.bar_show} onClick={(e) => e.stopPropagation()} {...barGuard} />}
      </div>
      {/* Закрыть — в углу, как у просмотра картинок: в третьем ряду панели на телефоне стоял одинокий ×. Гаснет вместе с панелью */}
      <button type="button" className="lightbox-close scene-close" onClick={tool(onClose)} aria-label={s.close} data-tip={`${s.close} (key Esc)`} {...barGuard}><IconClose /></button>
    </div>
  );
};

export default SceneView;
