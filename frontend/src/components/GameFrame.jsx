import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { dropTop, historyLevel, pushOver, useLayer } from '../layers';
import MimicLoader from './MimicLoader';
import GameCrash from './GameCrash';
import { useDelayedShow } from '../useDelayedShow';
import { rememberFullscreen } from '../launchGame';
import { frameUrl, loadTrouble, reportTrouble } from '../gameTrouble';
import { latestOf, launchPoint, loadResume } from '../resumePoint';
import { socket } from '../socket';
import { handoffPost, tabId, useHandoffBeat } from '../handoff';
import { EXIT_NOTE_MS, exitNoteOn, markRecapSeen, recapFor, recapSeen, rememberGameKeys, setExitNoteOn } from '../recap';
import RecapPlate from './RecapPlate';
import ExitNote from './ExitNote';
import { currentMe } from '../me';
import TogetherPanel from './TogetherPanel';
import InvitePlate from './InvitePlate';
import { IconClose } from './icons';
import { answerInvite, useInvites } from '../invites';
import { useTogetherHost } from '../together';
import { useTogetherDock } from '../togetherDock';
import { ghostsDevice, useGhosts } from '../ghosts';
import { touch } from '../privacy';
import { useCoversHidden } from '../coversHidden';
import { showToastNow } from './toastStore';
import { STALE_EVENT, setPlaying, watchNewBuild } from '../chunkReload';
import { confirmDialog } from '../confirm';

// Галерея библиотеки над игрой («Её сцены») — тяжёлая, грузится, только когда её открыли
const GameGallery = lazy(() => import('./GameGallery'));

// Сколько ждать, пока игра отправит сейвы перед закрытием рамки (rpg-fixes ждёт до 5 секунд)
const LEAVE_WAIT_MS = 6000;
// Рамка молчит столько — под мимиком строка «Игра ещё загружается» и «В библиотеку»; быстрый запуск текстом не мигает
const SLOW_MS = 8000;
// Сколько ждать, пока галерея над игрой снимет свои записи истории перед уходом (запасной срок layers.js — тот же)
const LAYERS_WAIT_MS = 1500;

// Игра на весь экран в рамке. Сама игра — на сервере игр (другой адрес), поэтому до страницы
// библиотеки ей не дотянуться; говорим с ней только сообщениями и только с её адреса.
// Уход из игры: «В библиотеку» или «Выход» в игре — rpg-fixes присылает rpg:leave, когда сейвы
// долетели. Кнопка «Назад» браузера — сначала просим игру уйти (rpg:leave-request) и ждём ответа.
// Адрес страницы на время игры — «?play=<игра>»: обновили страницу — игра откроется снова.
// Игра встала (движок остановился: rpg-fixes присылает rpg:crashed) — поверх неё экран с кнопками (GameCrash): «Перезапустить»
// открывает рамку заново с титула, «Продолжить: <место>» — на самом свежем сейве или моменте. Серверу — одно сообщение,
// владелец узнает, если это случилось не у него. «Скрыть» (H): в игре rpg-fixes закрывает экран и ставит паузу, а нам присылает rpg:quiet — вкладку подписывает
// App (событие rpg-quiet). H, нажатая здесь, мимо рамки, — тоже ей: rpg:quiet-toggle
// «Продолжить на телефоне» (handoff.js): пока рамка открыта, сервер знает, что игра здесь; другое устройство попросило её себе
// (handoff-take на номер этой вкладки) — уходим из игры так же, как «Назад» (rpg:leave-request, сейвы и «Где вышли»), и
// отвечаем ready: там игра запускается с того же места. onHandedOff — App показывает «Игра продолжена на телефоне».
// «Ранее в игре» (recap.js): вернулись после перерыва — над загружающейся игрой плашка с тем, что уже было (RecapPlate)
// «Играть вместе» (together.js, TogetherPanel): together — открыть панель сразу («Играть вместе» в окне игры); в игре её открывает
// пункт меню ⚙ (rpg:tg-open). Комната живёт, пока открыта рамка. На телефоне панель стоит в месте П игры, как её собственные: шторкой
// снизу или полосой справа (togetherDock.js); панель игры и она закрывают друг друга. На компьютере она лежит окном под ⚙: там своя
// панель игры в месте П (rpg:panel) сворачивает её в значок, а закрылась — она снова открыта. Значок встаёт в угол того, что осталось
// игре; плашки стука ждут числом на значке
// Всё, что рамка кладёт над игрой («Вместе», приглашение, «Вышла новая версия»), — один слой (.frame-layer): пока игра скрыта
// (rpg:quiet), показана без текста (rpg:clean) или открыто её меню ⚙ (rpg:menu), перемотка (rpg:rewind), шторка во весь экран
// (rpg:panel, full) или «Ранее в игре», он не виден, но живёт:
// комната и набранное на месте. «Назад» и Escape снимают в панели «Вместе» шаг (настройки комнаты, вопрос «Закончить?»), потом
// сворачивают её, а не уводят из игры; Escape из игры приходит сообщением rpg:tg-close (all — место отдано другой панели, свернуть сразу)
// «Её сцены» (rpg:gallery-open из карточки «Кто есть кто» в игре; без человека — пункт «Галерея» в меню ⚙, вся галерея игры): галерея библиотеки поверх игры, игра на паузе (rpg:hold). Пока она
// открыта, клавиши и жесты — её: H и два пальца размывают её (App), а не скрывают игру; Escape и «назад» закрывают её, рамка остаётся
// «Назад» — просьба уйти с причиной (why: back): игра с открытой панелью или меню закрывает их и отвечает rpg:stay — тогда остаёмся.
// Передачу на другое устройство (why: handoff) и уход с экрана остановки (why: crash) rpg:stay не держит: игра уходит, как раньше
// «Заметка на следующий раз» (ExitNote): ушли из игры сами после EXIT_NOTE_MS игры — рамка закрывается не сразу, а после одного
// необязательного поля (сейвы уже долетели). Саму игру при этом выгружаем: человек вышел — музыка, голоса и «Авто» под полем не идут.
// У поля своя запись в истории: «Назад» убирает его и закрывает рамку, а не уводит дальше по истории библиотеки. Не при передаче на
// другое устройство, не после остановки игры и не под замком.
// Клавиши самой игры (rpg:keys) рамка помнит для «Ранее в игре»

// Где встаёт «Играть вместе» (точки экрана игры). Полоса справа заняла угол ⚙ — в угол того, что осталось игре; шторка снизу ⚙ не
// трогает — на обычном месте под ней. Видна плашка после P — ниже неё. Столбик сообщений игры (col, rpg:col: карточка записки на
// карте, сообщения) задевает этот угол — тоже ниже него: на телефоне стоя столбик стоит как раз под ⚙. Телефон лёжа, картинка во весь
// экран: под ⚙ стоят кнопки пульта (row, rpg:pad-row — сколько точек от правого края они заняли) — на той же высоте, левее них. Плашка
// после P тогда стоит слева от этих кнопок, а не под ⚙ (toastSide, столько же с ней): левее и её. Окно обмена лёжа (side.right — 1, а не
// ширина полосы) стоит посередине и накрывает кнопки угла: левее них круг лёг бы на само окно, поэтому он у края — под их рядом, а нет
// ряда — под плашкой после P: та стоит тогда в этом же столбце. null — обычное место из together.css
const TG_GAP = 12;
const TG_UNDER_GEAR = 64;
const TG_UNDER_ROW = 116;
const TG_WIDTH = 320;
function tgPlace(side, toastAt, toastSide, col, row) {
  if (side?.right === 1) return { right: TG_GAP, top: row ? TG_UNDER_ROW : toastAt ? toastAt + 8 : TG_UNDER_GEAR };
  const taken = Math.max(row, toastSide);
  const right = side?.right ? side.right + TG_GAP : taken ? taken + 8 : TG_GAP;
  const dockLeft = window.innerWidth - right - Math.min(TG_WIDTH, window.innerWidth - 24);
  const colAt = col && col.right > dockLeft - 8 ? col.bottom : 0;
  const under = Math.max(toastSide ? 0 : toastAt, colAt);
  if (!side && !under && !taken) return null;
  const top = Math.max(side?.right ? TG_GAP : TG_UNDER_GEAR, under ? under + 8 : 0);
  return { right, top };
}

// Запись игры в истории: «назад» закрывает игру, а не уводит со страницы, а «?play=» в адресе открывает её снова после перезагрузки
const playUrl = (id) => {
  const params = new URLSearchParams(window.location.search);
  params.set('play', id);
  return `${window.location.pathname}?${params}`;
};
const pushPlay = (id) => pushOver({ rpgPlay: id }, playUrl(id));

const GameFrame = ({ game, url, origin, t, lang, onClose, onHandedOff, holdLoader = false, together = false, invite = '', locked = false }) => {
  const frameRef = useRef(null);
  // Скрыта ли игра сейчас (её «Скрыть», rpg:quiet): замку нужно знать, дошла ли до неё просьба скрыться
  const quietRef = useRef(false);
  // То же для отрисовки: слой рамки не лежит на скрытой игре. Не виден он и под «Картинкой без текста» (rpg:clean), и под меню ⚙
  // (rpg:menu) и перемоткой (rpg:rewind): значок «Вместе» и стук ложились бы на его плитки и её вкладки, и палец попадал бы в них
  const [quiet, setQuiet] = useState(false);
  const [clean, setClean] = useState(false);
  const [menuOn, setMenuOn] = useState(false);
  const [rewindOn, setRewindOn] = useState(false);
  // Шторка игры во весь экран или с клавиатурой (rpg:panel, full): значок встал бы на её крестик
  const [sheetFull, setSheetFull] = useState(false);
  // Плашка «Ранее в игре»: { away, text, engine }; пока она на экране, игра под ней грузится, но клавиш не получает. Слой рамки под ней
  // спрятан: панель комнаты, открытая вместе с игрой, закрывала бы на телефоне её «Играть»
  const [recap, setRecap] = useState(null);
  const recapOpen = !!recap && !recap.closed;
  const covered = quiet || clean || menuOn || rewindOn || sheetFull || recapOpen || locked;
  // Заперто (и миг после): «назад» в истории — не просьба выйти из игры, см. эффект замка ниже
  const lockedRef = useRef(false);
  const goneRef = useRef(false);
  // Уровень слоёв записи игры в истории (rpgLayer): записи выше — слои над игрой (галерея «Её сцены», её просмотр и плеер). Их шаг
  // «назад» — их закрытие (layers.js), а не уход из игры, даже если слои успели положить запись заново посреди того же шага
  const playLevelRef = useRef(0);
  const lockedProp = useRef(locked);
  useEffect(() => { lockedProp.current = locked; }, [locked]);
  const boxRef = useRef(null);
  // Сама рамка — ещё и для отрисовки: галерея «Её сцены» рисуется в неё (портал), а ref во время отрисовки не читают
  const [box, setBox] = useState(null);
  const boxCb = useCallback((el) => { boxRef.current = el; setBox(el); }, []);
  // Пока игра не прислала onLoad — на чёрном мимик 64 (через 250 мс, не меньше 400 мс). Исчезает сразу, без затухания
  const [loaded, setLoaded] = useState(false);
  const { busy: waiting } = useDelayedShow(!loaded);
  const { show: slow } = useDelayedShow(!loaded, SLOW_MS);
  // Есть ли в рамке кому ответить на просьбу уйти: страница игры загрузилась или уже прислала хоть что-то. Обработчик «назад» создан
  // один раз на игру, поэтому ref, а не loaded
  const aliveRef = useRef(false);
  useEffect(() => { if (loaded) aliveRef.current = true; }, [loaded]);
  // Остановка игры: { message, plugin, line, engine, scene }. src — адрес рамки (после перезапуска другой), run — номер запуска:
  // с новым номером рамка создаётся заново, даже если адрес тот же
  const [crash, setCrash] = useState(null);
  // Игра уже падала на старте раньше (loadTrouble): экран остановки скажет об этом и первой кнопкой предложит библиотеку
  const [before, setBefore] = useState(null);
  const [src, setSrc] = useState(url);
  const [run, setRun] = useState(0);
  const [point, setPoint] = useState(null);
  const finishRef = useRef(() => {});
  // Запуск с «Играть» (LaunchIntro): пока поверх идёт переход, мимика нет — его 250 мс отсчитываются от чёрного
  // экрана; а игра проявляется за 200 мс, когда переход ушёл и она загрузилась
  const [introduced] = useState(holdLoader);
  // Слой поверх окон (layers.js): Escape нужен самой игре — окну игры под рамкой он не достаётся.
  // Историю рамка ведёт сама (ниже), Tab — по игре
  useLayer(boxRef, () => {}, { history: false, escape: false, trap: false, focus: 'iframe' });
  // onClose у App новая на каждую отрисовку — держим последнюю, чтобы не перезапускать эффект
  const onCloseRef = useRef(onClose);
  const onHandedRef = useRef(onHandedOff);
  const gameRef = useRef(game);
  useEffect(() => { onCloseRef.current = onClose; onHandedRef.current = onHandedOff; gameRef.current = game; });
  useHandoffBeat(game.id);
  const tg = useTogetherHost({ game, frameRef, origin, labels: { turn: t.together.coop_turn_host, turnPad: t.together.coop_turn_pad } });
  useGhosts({ game, frameRef, origin, t });
  const [tgOpen, setTgOpen] = useState(together);
  // «Начать и позвать» (окно приглашения, kind «Вместе»): человека зовёт сама комната, как только она открылась — один раз на комнату
  const inviteRef = useRef(tg.invite);
  useEffect(() => { inviteRef.current = tg.invite; });
  const invitedRoom = useRef('');
  const roomId = tg.room?.room;
  useEffect(() => {
    if (!invite || !roomId || invitedRoom.current === roomId) return;
    invitedRoom.current = roomId;
    inviteRef.current(invite).then((r) => { if (r?.error) showToastNow(r.error === 'slow' ? t.invite.slow : t.invite.failed, 'error'); });
  }, [invite, roomId, t]);
  // Приглашение поверх игры: «После игры» прячет плашку, и приглашение ждёт полосой в библиотеке
  const { in: invitesIn } = useInvites();
  const [later, setLater] = useState(() => new Set());
  const shownInvite = !locked && !crash ? invitesIn.find((i) => !later.has(i.id)) : null;
  const plate = shownInvite && (
    <InvitePlate key={shownInvite.id} invite={shownInvite} t={t} hidden={covered} sameGame={shownInvite.game === game.id && ghostsDevice()}
      onAfter={(i) => setLater((set) => new Set(set).add(i.id))} onOkay={(i) => answerInvite(i.id, true)} onNotNow={(i) => answerInvite(i.id, false)} />
  );
  const tgStart = tg.start;
  useEffect(() => { if (together) tgStart(); }, [together, tgStart]);
  const openTogetherRef = useRef(() => {});
  useEffect(() => {
    if (!lang || recapSeen(game.id)) return undefined;
    let alive = true;
    const { quick, made } = recapFor(game.id, lang);
    quick.then((d) => {
      if (!alive || !(d?.away >= 3)) return;
      markRecapSeen(game.id);
      setRecap(d);
      // Пересказ ещё делается (окно игры заказало его при открытии) — встанет на место записей «Пути», когда придёт
      if (!d.text) made().then((m) => { if (alive && m?.text) setRecap((r) => (r && !r.closed ? { ...r, text: m.text, engine: m.engine } : r)); });
    });
    return () => { alive = false; };
  }, [game.id, lang]);
  const closeRecap = () => setRecap((r) => (r ? { ...r, closed: true } : r));
  // «Назад» над листом закрывает лист: слушатель заводится один раз на игру, поэтому через ref
  const recapBack = useRef(null);
  useEffect(() => { recapBack.current = recapOpen ? closeRecap : null; });
  // Лист глухой: карта или бой под ним ждут, пока его не уберут (rpg:hold, when: 'play' — встать игра решает сама: загрузку и титул не
  // держим). Лист убрала остановка игры — отпускаем тоже
  const recapHeld = useRef(false);
  useEffect(() => {
    const on = loaded && recapOpen && !crash;
    if (on === recapHeld.current) return;
    recapHeld.current = on;
    frameRef.current?.contentWindow?.postMessage({ type: 'rpg:hold', on, when: 'play' }, origin);
  }, [loaded, recapOpen, crash, origin]);
  // «Её сцены»: { pid, cast, name, line } — чья галерея (ключ и подписи) и на чём стоит игра (тусклая строка «Игра на паузе»); null — закрыта
  const [gallery, setGallery] = useState(null);
  const galleryOn = !!gallery && !crash && !locked;
  const galleryRef = useRef(false);
  useEffect(() => { galleryRef.current = galleryOn; }, [galleryOn]);
  const post = (msg) => frameRef.current?.contentWindow?.postMessage(msg, origin);
  // Полный экран включила страница, а не игра: игра в рамке его не видит, а переключатель ⚙ «Во весь экран» должен быть верным
  useEffect(() => {
    const send = () => post({ type: 'rpg:fs-state', on: !!(document.fullscreenElement || document.webkitFullscreenElement) });
    document.addEventListener('fullscreenchange', send);
    document.addEventListener('webkitfullscreenchange', send);
    return () => { document.removeEventListener('fullscreenchange', send); document.removeEventListener('webkitfullscreenchange', send); };
  });
  // Игра на паузе ради галереи (rpg:hold): отпустить её надо и тогда, когда галерею убрал замок
  const heldRef = useRef(false);
  const openGallery = (g) => {
    if (lockedProp.current) return;
    setGallery(g);
    if (!heldRef.current) post({ type: 'rpg:hold', on: true });
    heldRef.current = true;
  };
  // Размыли ли галерею, пока она открыта (H, два пальца, «Прятать, когда ухожу со страницы»): последнее переключение размытия за это время.
  // Постоянное размытие библиотеки, включённое до галереи, — не просьба скрыть игру: до галереи игра была на виду
  const coversHidden = useCoversHidden();
  const hidOverRef = useRef(false);
  const hidWas = useRef(coversHidden);
  useEffect(() => {
    if (!galleryOn) hidOverRef.current = false;
    else if (coversHidden !== hidWas.current) hidOverRef.current = coversHidden;
    hidWas.current = coversHidden;
  }, [galleryOn, coversHidden]);
  const closeGallery = () => {
    // Закрыли размытую (H или два пальца над ней) — игра открывается под своим «Скрыть», а не на виду: скрытие снимает только сам человек
    const hidden = hidOverRef.current;
    hidOverRef.current = false;
    setGallery(null);
    if (heldRef.current) post({ type: 'rpg:hold', on: false });
    heldRef.current = false;
    if (hidden) post({ type: 'rpg:quiet-set', on: true });
  };
  const openGalleryRef = useRef(openGallery);
  const closeGalleryRef = useRef(closeGallery);
  useEffect(() => { openGalleryRef.current = openGallery; closeGalleryRef.current = closeGallery; });
  // Замок убирает и галерею (он прячет всё, что над игрой); игру он скрывает сам
  useEffect(() => { if (locked && heldRef.current) closeGalleryRef.current(); }, [locked]);
  // Галерею закрыли — клавиши снова игре (iframe был inert, фокус уходил в галерею)
  const galleryWas = useRef(false);
  useEffect(() => {
    if (galleryWas.current && !galleryOn) frameRef.current?.focus();
    galleryWas.current = galleryOn;
  }, [galleryOn]);
  // Своя панель игры в месте П (rpg:panel): { right, bottom } — сколько точек она заняла справа и снизу; null — закрыта. toastAt — низ
  // плашки после P (rpg:toast), пока она видна, иначе 0. tgPeek — значок «Играть вместе» нажали при открытой П: панель комнаты открыта
  const [side, setSide] = useState(null);
  const [toastAt, setToastAt] = useState(0);
  const [toastSide, setToastSide] = useState(0);
  const [col, setCol] = useState(null);
  const [row, setRow] = useState(0);
  const [tgPeek, setTgPeek] = useState(false);
  // Новая страница игры (перезапуск в той же рамке): прежних панели, столбика сообщений, меню, перемотки и плашки «Момент сохранён» нет,
  // пока она сама о них не скажет. Знак — её первое слово (rpg:place), а не onLoad: тяжёлая страница догружается секунды, меню ⚙ в ней уже
  // открывают, и сброс по onLoad клал круг «Вместе» на его плитки. Старая страница rpg:place не шлёт — тогда по onLoad (freshRef)
  const freshRef = useRef(false);
  const forgetPage = () => { setSide(null); setCol(null); setClean(false); setMenuOn(false); setRewindOn(false); setSheetFull(false); setToastAt(0); setToastSide(0); };
  // Шаг внутри панели: '' — первый экран, 'more' — «Настройки комнаты», 'end' — вопрос «Закончить?». Свернули — снова первый
  const [tgStep, setTgStep] = useState('');
  // Панель «Играть вместе» на виду. «Назад» и Escape тогда — ей: слушатели заводятся один раз на игру, поэтому через ref. Игре говорим
  // то же (rpg:tg-panel): нажатия в ней сюда не доходят, и Escape она пришлёт сама
  const tgUp = tgOpen && (!side || tgPeek) && !crash;
  const tgShown = tgUp && !covered;
  const collapseTg = () => { setTgOpen(false); setTgPeek(false); setTgStep(''); frameRef.current?.focus(); };
  const tgBack = () => { if (tgStep) setTgStep(''); else collapseTg(); };
  // Попросили из меню игры — открываем и поверх её панели (tgPeek), а не кругом рядом с ней
  useEffect(() => { openTogetherRef.current = () => { setTgOpen(true); setTgPeek(true); tgStart(); }; });
  const tgRef = useRef({ shown: false, back: () => {}, collapse: () => {} });
  useEffect(() => { tgRef.current = { shown: tgShown, back: tgBack, collapse: collapseTg }; });
  const tgPanelRef = useRef(null);
  // «Картинка без текста» — вся картинка на своём месте: шторка его на это время отдаёт. Под «Ранее в игре» — тоже: иначе «назад» закрывал
  // бы сперва её, невидимую
  const { dock, tall } = useTogetherDock({ frameRef, panelRef: tgPanelRef, origin, run, loaded, open: tgUp && !clean && !recapOpen, shown: tgShown });
  // «Ранее в игре» → лицо: карточку этого человека открывает игра (rpg:whois-card), когда загрузится
  const cardRef = useRef('');
  // Плашку убрали — клавиши снова игре. Фокус ставим после отрисовки, а не в closeRecap: там у рамки ещё inert,
  // и focus() браузер молча пропускает (стрелки не доходили до игры, пока не щёлкнешь в неё)
  const recapClosed = !!recap?.closed;
  useEffect(() => { if (recapClosed) frameRef.current?.focus(); }, [recapClosed]);
  // «Заметка на следующий раз»: спросить ли при этом выходе. closeRef — что сделать, когда поле убрали (закрыть рамку)
  // Вышла новая версия, пока играют: страницу сами не перезагружаем (chunkReload.js), под ⚙ — плашка с кнопкой. 'later' — человек её
  // закрыл: chunkReload напоминает раз в три минуты, а плашка до следующего запуска игры не нужна
  const [stale, setStale] = useState(false);
  useEffect(() => {
    setPlaying(true);
    const on = () => setStale((s) => s || true);
    window.addEventListener(STALE_EVENT, on);
    // Не ждём ошибки ленивого куска: к тому времени «Страница сломалась» уже снесла бы игру
    const stop = watchNewBuild();
    return () => { setPlaying(false); stop(); window.removeEventListener(STALE_EVENT, on); };
  }, []);
  const startedRef = useRef(0);
  useEffect(() => { startedRef.current = Date.now(); }, []);
  const crashRef = useRef(false);
  const [exitAsk, setExitAsk] = useState(false);
  const exitAskRef = useRef(false);
  // Игра выгружена (ушли из неё, на экране поле): назад её не грузим, даже когда поле убрали, а рамка ещё не закрылась
  const [unloaded, setUnloaded] = useState(false);
  const closeRef = useRef(() => {});
  // «Назад» под полем — то же, что его Escape (ExitNote): изменённую заметку сохранить, нетронутую — просто уйти
  const noteLeaveRef = useRef(null);
  const who = () => currentMe()?.id || 'owner';
  const wantsNote = () => !crashRef.current && !lockedProp.current && Date.now() - startedRef.current >= EXIT_NOTE_MS && exitNoteOn(who());
  const wantsNoteRef = useRef(wantsNote);
  useEffect(() => { wantsNoteRef.current = wantsNote; crashRef.current = !!crash; });
  const noteDone = ({ never } = {}) => {
    if (!exitAskRef.current) return;
    exitAskRef.current = false;
    if (never) setExitNoteOn(who(), false);
    setExitAsk(false);
    closeRef.current();
  };
  const noteDoneRef = useRef(noteDone);
  useEffect(() => { noteDoneRef.current = noteDone; });

  useEffect(() => {
    let done = false;
    let timer = null;
    // Игру попросило другое устройство: { to, device } — чей номер вкладки ждёт ответа и что это за устройство
    let handed = null;
    // О чём попросили игру: 'back' — «назад» (игра может остаться, закрыв свою панель: rpg:stay), 'handoff' — отдать её, 'crash' — уйти с
    // экрана остановки
    let asked = '';
    const askLeave = (why) => {
      asked = why;
      // Страница игры ещё не пришла: сохранять нечего и ответить некому — раньше «назад» на медленной сети срабатывал через 6 секунд
      if (!aliveRef.current) { finish(); return; }
      frameRef.current?.contentWindow?.postMessage({ type: 'rpg:leave-request', why }, origin);
      clearTimeout(timer);
      timer = setTimeout(finish, LEAVE_WAIT_MS);
    };
    // Уходим, а над игрой галерея «Её сцены»: что сделать, когда она сняла свои записи истории (шаг «назад» до записи игры)
    let afterGallery = null;
    // Закрыть рамку. Ушли кнопкой в игре — убираем и «?play=» из истории. Ушли сами после долгой игры — сначала «Заметка на следующий
    // раз» (ExitNote), рамка закроется, когда её уберут
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      // Над игрой галерея «Её сцены» (так бывает, когда игру забирает другое устройство): её записи в истории выше записи игры. Сначала
      // закрываем её — свои записи она снимет сама одним шагом (layers.js), — и уходим уже с записи игры, как всегда. Иначе «назад» с
      // записи игры не сделали бы, и после рамки в адресе осталось бы «?play=»: обновили вкладку — отданная игра запустилась бы снова.
      // Самим шагать мимо записей галереи нельзя: её шаг пришёлся бы поверх нашего, и история ушла бы на запись дальше
      if (galleryRef.current && historyLevel() > playLevelRef.current) {
        afterGallery = leave;
        closeGalleryRef.current();
        timer = setTimeout(() => { const go = afterGallery; afterGallery = null; go?.(); }, LAYERS_WAIT_MS);
        return;
      }
      leave();
    };
    const leave = () => {
      if (!handed && wantsNoteRef.current()) {
        closeRef.current = close;
        exitAskRef.current = true;
        // Ушли кнопкой в игре — запись игры («?play=») ещё в истории, «Назад» с неё и уберёт поле. Ушли «Назад» — её уже нет:
        // кладём свою, иначе второе «Назад» ушло бы со страницы библиотеки или закрыло окно игры под рамкой
        if (window.history.state?.rpgPlay !== game.id) pushOver({ rpgNote: game.id });
        setUnloaded(true);
        setExitAsk(true);
        return;
      }
      close();
    };
    const close = () => {
      const entry = window.history.state;
      if (entry?.rpgPlay === game.id || entry?.rpgNote === game.id) dropTop();
      // Сейвы долетели (или игра не ответила за LEAVE_WAIT_MS) — тому устройству можно запускать
      if (handed) {
        handoffPost('ready', { game: game.id, to: handed.to }).catch(() => {});
        onHandedRef.current?.({ game: gameRef.current, device: handed.device });
      }
      onCloseRef.current();
    };
    const onTake = (d) => {
      // Уже уходим, на экране «Заметка на следующий раз»: сейвы долетели — отдаём игру сразу, без заметки
      if (done && exitAskRef.current && !handed && d?.game === game.id && d.to === tabId()) {
        handed = { to: d.from, device: d.device };
        noteDoneRef.current();
        return;
      }
      if (done || handed || d?.game !== game.id || d.to !== tabId()) return;
      handed = { to: d.from, device: d.device };
      askLeave('handoff');
    };
    finishRef.current = finish;
    const onMessage = (e) => {
      if (e.origin !== origin || e.source !== frameRef.current?.contentWindow) return;
      aliveRef.current = true;
      if (e.data?.type === 'rpg:crashed') {
        const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
        const info = {
          message: text(e.data.message, 300), plugin: /^[\w .()-]{1,80}\.js$/.test(e.data.plugin || '') ? e.data.plugin : '',
          line: Number(e.data.line) || 0, engine: text(e.data.engine, 20), scene: text(e.data.scene, 60), files: text(e.data.files, 400),
        };
        setCrash(info);
        reportTrouble(game.id, { kind: 'crash', message: info.message, plugin: info.plugin });
      }
      // Сторож зависания (rpg-fixes, setupLoadingHint): игра не упала, а стоит без новых байт. Тот же экран остановки с другим
      // текстом; дошла до первой сцены (rpg:unstuck) — экран убираем сам. Владельцу тревогу не шлём: сторож пишет в журнал ошибок
      if (e.data?.type === 'rpg:stuck') {
        const file = typeof e.data.file === 'string' ? e.data.file.slice(0, 300) : '';
        const bytes = Math.max(0, Number(e.data.bytes) || 0);
        const files = typeof e.data.files === 'string' ? e.data.files.slice(0, 400) : '';
        setCrash((c) => c || { message: `The game stopped loading: ${file || 'unknown file'}, ${bytes} bytes received`, plugin: '', line: 0, engine: '', scene: '', files, hang: { file, bytes } });
      }
      if (e.data?.type === 'rpg:unstuck') setCrash((c) => (c?.hang ? null : c));
      if (e.data?.type === 'rpg:leave') finish();
      // ⚙ «Во весь экран» в игре: запоминаем выбор для следующих запусков; выключили, а полный экран держит страница
      // (его включили мы при запуске) — выходим: у игры в рамке своего полного экрана нет
      if (e.data?.type === 'rpg:fullscreen') {
        rememberFullscreen(!!e.data.on);
        if (!e.data.on && (document.fullscreenElement || document.webkitFullscreenElement)) (document.exitFullscreen || document.webkitExitFullscreen)?.call(document)?.catch?.(() => {});
      }
      // «Назад» закрыл панель или меню игры, а не игру: запись игры в истории — обратно, иначе следующее «назад» ушло бы из окна игры
      if (e.data?.type === 'rpg:stay' && asked === 'back' && !done && !handed) {
        asked = '';
        clearTimeout(timer);
        if (window.history.state?.rpgPlay !== game.id) playLevelRef.current = pushPlay(game.id);
      }
      if (e.data?.type === 'rpg:place') { freshRef.current = true; forgetPage(); }
      if (e.data?.type === 'rpg:tg-open') openTogetherRef.current();
      if (e.data?.type === 'rpg:tg-close') tgRef.current[e.data.all ? 'collapse' : 'back']();
      // Карточка «Кто есть кто» в игре → «Её сцены»: ключ человека, реплика на экране и имя того, кто её говорит; cast — как игра пишет
      // его имя (подписи ряда «Кто в сцене»): по ним галерея выберет его, даже если сервер не успел сказать, чьи подписи (cast.who)
      if (e.data?.type === 'rpg:gallery-open' && typeof e.data.id === 'string' && /^[\w-]{0,64}$/.test(e.data.id)) {
        const line = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
        const cast = Array.isArray(e.data.cast) ? e.data.cast.filter((x) => typeof x === 'string' && x && x.length <= 80).slice(0, 12) : [];
        openGalleryRef.current({ pid: e.data.id, cast, name: line(e.data.name, 60), line: line(e.data.line, 160) });
      }
      // Панель игры в месте П и плашка после P: где они сейчас — по ним встаёт свёрнутое «Играть вместе». own — там сама «Вместе»
      const px = (v) => Math.max(0, Math.min(4000, Math.round(Number(v) || 0)));
      if (e.data?.type === 'rpg:panel') { setSide(e.data.open && !e.data.own ? { right: px(e.data.right), bottom: px(e.data.bottom) } : null); setTgPeek(false); }
      if (e.data?.type === 'rpg:toast') { setToastAt(e.data.on ? px(e.data.bottom) : 0); setToastSide(e.data.on ? px(e.data.right) : 0); }
      if (e.data?.type === 'rpg:col') setCol(e.data.on ? { left: px(e.data.left), right: px(e.data.right), bottom: px(e.data.bottom) } : null);
      if (e.data?.type === 'rpg:keys') rememberGameKeys(game.id, e.data.keys);
      // Ряд пульта новая страница игры называет сама, как только запустилась (и 0 тоже), — часто раньше её onLoad, поэтому там его не сбрасываем
      if (e.data?.type === 'rpg:pad-row') setRow(px(e.data.right));
      if (e.data?.type === 'rpg:clean') setClean(!!e.data.on);
      if (e.data?.type === 'rpg:menu') setMenuOn(!!e.data.on);
      if (e.data?.type === 'rpg:rewind') setRewindOn(!!e.data.on);
      if (e.data?.type === 'rpg:panel') setSheetFull(!!(e.data.open && e.data.full));
      if (e.data?.type === 'rpg:quiet') { quietRef.current = !!e.data.on; setQuiet(!!e.data.on); window.dispatchEvent(new CustomEvent('rpg-quiet', { detail: !!e.data.on })); }
      // Нажатия в игре до страницы не доходят: игра сама говорит, что человек здесь — замок не запрёт её посреди боя и «Сейчас здесь» (hereNow.js)
      if (e.data?.type === 'rpg:active') { touch(); window.dispatchEvent(new Event('rpg-active')); }
    };
    // Снимок (P), перемотка (Backspace) и чит-меню (C), нажатые мимо рамки, — тоже игре (rpg-fixes, setupSceneMarks;
    // занятую игрой C там не перехватят — freeKey)
    const RELAY = { KeyP: 'shot', Backspace: 'rewind', KeyC: 'cheats' };
    const onKey = (e) => {
      // Нажали кнопку в самой панели «Вместе» — фокус уже не в игре. Escape, который взял слой повыше (вопрос, галерея), не трогаем
      if (e.key === 'Escape' && tgRef.current.shown && !e.defaultPrevented) { e.preventDefault(); tgRef.current.back(); return; }
      if ((e.code !== 'KeyH' && !RELAY[e.code]) || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      // Над игрой галерея: H — её размытие (App), а снимок, перемотка и чит-меню игре на паузе не нужны
      if (galleryRef.current) return;
      if (e.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      e.preventDefault();
      // Перемотку и читы дальше ведут клавишами (стрелки, Escape) — фокус туда же
      if (RELAY[e.code]) { frameRef.current?.contentWindow?.postMessage({ type: 'rpg:key', action: RELAY[e.code] }, origin); frameRef.current?.focus(); }
      else frameRef.current?.contentWindow?.postMessage({ type: 'rpg:quiet-toggle' }, origin);
    };
    // Два пальца по панели или плашке рамки — тоже «Скрыть» (App.jsx): игра под ними этих касаний не видит
    const onHide = () => frameRef.current?.contentWindow?.postMessage({ type: 'rpg:quiet-toggle' }, origin);
    // «Назад» в браузере: игра отправит сейвы и ответит rpg:leave; не ответила — закрываем сами
    const onPop = (e) => {
      // Галерея над игрой сняла свои записи перед уходом (finish) — теперь с записи игры уходим и сами
      if (afterGallery) {
        if (historyLevel() > playLevelRef.current) return;
        clearTimeout(timer);
        const go = afterGallery;
        afterGallery = null;
        go();
        return;
      }
      // «Назад» под «Заметкой на следующий раз» — уйти, не потеряв написанного. Свой шаг (окна под рамкой снимают свои записи) — не «Назад»
      if (done && exitAskRef.current) {
        if (!lockedRef.current && !e.ownStep) (noteLeaveRef.current || (() => noteDoneRef.current()))();
        return;
      }
      // Запись игры на месте или выше неё — «назад» снял слой над игрой (галерею «Её сцены», её просмотр), а не саму игру
      const st = window.history.state;
      if (done || st?.rpgPlay === game.id || (st?.rpgLayer || 0) > playLevelRef.current) return;
      // Шаг не человека (layers.js): под игрой закрылось окно («Вместе», «Позвать», всё — при замке) и сняло со своей записью и нашу.
      // Заперто — кладём без адреса игры: она стережёт «назад», иначе оно увело бы со страницы вместе с игрой
      if (e.ownStep) { if (e.ownStep === 'last') playLevelRef.current = lockedRef.current ? pushOver({ rpgPlay: game.id }) : pushPlay(game.id); return; }
      if (lockedRef.current) return;
      // Экран «Игра остановилась» — выходим сразу: панель, что осталась открытой под ним, не видна, и закрывать её незачем
      if (crashRef.current) { askLeave('crash'); return; }
      if (recapBack.current) { recapBack.current(); playLevelRef.current = pushPlay(game.id); return; }
      // Над игрой открыта «Играть вместе»: «назад» снимает её шаг или сворачивает её. Уйти значило бы закончить комнату и гостям
      if (tgRef.current.shown) { tgRef.current.back(); playLevelRef.current = pushPlay(game.id); return; }
      askLeave('back');
    };

    playLevelRef.current = window.history.state?.rpgPlay === game.id ? historyLevel() : pushPlay(game.id);
    window.addEventListener('message', onMessage);
    window.addEventListener('popstate', onPop);
    document.addEventListener('keydown', onKey);
    window.addEventListener('rpg-hide', onHide);
    socket.on('handoff-take', onTake);
    // Страница под игрой не прокручивается
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      window.removeEventListener('popstate', onPop);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('rpg-hide', onHide);
      socket.off('handoff-take', onTake);
      // Игру закрыли скрытой — обложки так и остаются размытыми (App), но «как было до» забываем
      window.dispatchEvent(new CustomEvent('rpg-quiet', { detail: null }));
      document.body.style.overflow = overflow;
    };
  }, [game.id, origin]);

  // Замок (privacy.js): рамка остаётся, но игра скрывается сама — тёмный экран, пауза, звук выключен (её «Скрыть»), а гостям
  // «Играть вместе» вместо картинки идёт пустой кадр (together-host.js так поступает со скрытой игрой). Просим, пока не ответит:
  // игра могла ещё не загрузиться. После замка она остаётся скрытой — вернуть её нажатием или H, как обычно
  useEffect(() => {
    if (!locked) return undefined;
    const ask = () => { if (!quietRef.current) frameRef.current?.contentWindow?.postMessage({ type: 'rpg:quiet-set', on: true }, origin); };
    ask();
    const timer = setInterval(ask, 700);
    return () => clearInterval(timer);
  }, [locked, origin, run]);
  // И адрес страницы молчит: «?play=<игра>» на время замка убираем. Окна под игрой (окно игры) с замком исчезают и снимают
  // свои записи истории. Открыли — запись игры убираем, пока окна возвращают свои, и кладём заново поверх них, уже с адресом
  useEffect(() => {
    if (!locked) return undefined;
    lockedRef.current = true;
    const bare = setTimeout(() => {
      if (window.location.search) window.history.replaceState(window.history.state, '', window.location.pathname);
    }, 400);
    return () => {
      clearTimeout(bare);
      if (!exitAskRef.current && window.history.state?.rpgPlay === game.id) dropTop();
      setTimeout(() => {
        // Всё ещё заперто (в разработке React снимает и ставит эффект дважды) — ждём настоящего открытия
        if (lockedProp.current) return;
        lockedRef.current = false;
        // Уже уходим (на экране «Заметка на следующий раз») — запись игры не возвращаем: рамка вот-вот закроется
        if (goneRef.current || exitAskRef.current) return;
        if (window.history.state?.rpgPlay === game.id) window.history.replaceState(window.history.state, '', playUrl(game.id));
        else playLevelRef.current = pushPlay(game.id);
      }, 150);
    };
  }, [locked, game.id]);
  useEffect(() => { goneRef.current = false; return () => { goneRef.current = true; }; }, []);

  // Есть ли с чего продолжить: узнаём, когда игра встала, а не заранее — на каждый запуск лишний запрос не нужен
  useEffect(() => {
    if (!crash) return undefined;
    let alive = true;
    loadResume(game.id).then((data) => { if (alive) setPoint(latestOf(data, t)); }).catch(() => {});
    return () => { alive = false; };
  }, [crash, game.id, t]);
  // «То же было 27.11 в Firefox на Windows»: спрашиваем, когда игра встала (не на зависании — там своя строка). Свежий сбой, из-за
  // которого экран открылся, не в счёт: берём то, что началось раньше чем 10 секунд назад
  useEffect(() => {
    if (!crash || crash.hang) return undefined;
    let alive = true;
    loadTrouble(game.id, Date.now() - 10000).then((x) => { if (alive) setBefore(x); });
    return () => { alive = false; setBefore(null); };
  }, [crash, game.id]);
  const reopen = (target) => {
    setCrash(null);
    setLoaded(false);
    aliveRef.current = false;
    // Новая страница игры ничего не держит: галерея, которую закрыла остановка игры, не встаёт снова
    setGallery(null);
    heldRef.current = false;
    setSrc(frameUrl(url, target));
    // Новая страница игры открывается не скрытой
    quietRef.current = false;
    setQuiet(false);
    setRun((n) => n + 1);
  };

  // Щёлкнули или коснулись в слое рамки («Пустить», код) — клавиши снова у игры: стрелки, Escape, ⚙. Нажали клавишей (detail 0) — человек
  // идёт по панели Tab, фокус не трогаем. Не сразу: шаг панели ставит фокус на свою кнопку, а вопрос — на себя (он не в слое — остаётся ему)
  const layerRef = useRef(null);
  const keysToGame = (e) => {
    if (!e.detail) return;
    setTimeout(() => {
      const at = document.activeElement;
      if (at === document.body || layerRef.current?.contains(at)) frameRef.current?.focus();
    });
  };

  const tgOn = tgOpen || !!tg.room || tg.knocks.length > 0;
  // Плашка о новой версии — на том же месте, что приглашение, под ⚙: внизу она ложилась на пульт и реплику. Место занято — ждёт
  const stalePlate = stale === true && !plate && !recapOpen && (
    <div className="game-stale" role="status">
      <span>{t.game_stale.text}</span>
      <button type="button" className="meta-status-btn sm" onClick={async () => {
        if (await confirmDialog({ title: t.game_stale.ask_title, text: t.game_stale.ask_text, confirmLabel: t.game_stale.btn })) window.location.reload();
        else { setStale('later'); frameRef.current?.focus(); }
      }}>{t.game_stale.btn}</button>
      <button type="button" className="tg-x" onClick={() => { setStale('later'); frameRef.current?.focus(); }} aria-label={t.game_stale.later} data-tip={t.game_stale.later}><IconClose /></button>
    </div>
  );

  // Столбик сообщений посередине мешает панели и плашкам, а одному кругу в углу — нет: лёжа он зря опускался на кнопки пульта
  const alone = !tgUp && !plate && (!!side || !(tg.knocks.length + tg.asks.length + tg.joined.length));
  const colNear = alone && col && col.right < window.innerWidth - (side?.right || Math.max(row, toastSide)) - 64 ? null : col;

  return (
    <div ref={boxCb} className={`game-frame${locked ? ' locked' : ''}${introduced ? ' intro' : ''}${introduced && holdLoader ? ' holding' : ''}${introduced && loaded && !holdLoader ? ' revealed' : ''}`}>
      {!unloaded && <iframe
        key={run}
        ref={frameRef}
        src={src}
        inert={crash || recapOpen || locked || galleryOn ? true : undefined}
        // Заперто — названия игры в странице нет
        title={locked ? undefined : game.displayTitle || game.title || game.id}
        // Без allow-top-navigation: игра не уведёт страницу библиотеки. allow-same-origin — у игры
        // свой адрес (не библиотеки), ей нужно своё хранилище
        sandbox="allow-scripts allow-same-origin allow-forms allow-pointer-lock allow-modals allow-downloads allow-popups allow-popups-to-escape-sandbox allow-orientation-lock"
        allow="fullscreen; autoplay; gamepad; screen-wake-lock"
        allowFullScreen
        onLoad={() => {
          if (!freshRef.current) forgetPage();
          freshRef.current = false;
          setLoaded(true); tg.frameLoaded();
          post({ type: 'rpg:fs-state', on: !!(document.fullscreenElement || document.webkitFullscreenElement) });
          if (!recapOpen && !galleryRef.current) frameRef.current?.focus();
          if (cardRef.current) { post({ type: 'rpg:whois-card', id: cardRef.current }); cardRef.current = ''; }
        }}
      />}
      {/* Ушли из игры — под «Заметкой на следующий раз» слоя нет: панель комнаты закрывала её поле и кнопки */}
      {!crash && !exitAsk && (
        <div ref={layerRef} className={`frame-layer${covered ? ' off' : ''}`} onClick={keysToGame}>
          {tgOn && (
            <TogetherPanel t={t} tg={tg} open={tgUp} hush={!!side} place={tgPlace(side, toastAt, toastSide, colNear, row)} extra={plate}
              dock={dock} tall={tall} panelRef={tgPanelRef} step={tgStep} onStep={setTgStep}
              onOpen={() => { setTgOpen(true); setTgPeek(true); }} onCollapse={collapseTg} />
          )}
          {(plate || stalePlate) && !tgOn && (() => {
            const at = tgPlace(side, toastAt, toastSide, col, row);
            return <div className={`inv-dock${at ? ' placed' : ''}`} style={at ? { '--tg-right': `${at.right}px`, '--tg-top': `${at.top}px` } : undefined}>{plate || stalePlate}</div>;
          })()}
        </div>
      )}
      {waiting && !holdLoader && !crash && !recapOpen && <div className="game-frame-wait"><MimicLoader size={64} /></div>}
      {slow && !loaded && !crash && !recapOpen && (
        <div className="game-frame-slow">
          <p role="status">{t.game_slow}</p>
          <button type="button" className="meta-status-btn" onClick={() => finishRef.current()}>{t.game_crash.leave}</button>
        </div>
      )}
      {recapOpen && !crash && (
        <RecapPlate game={game} t={t} lang={lang} recap={recap} onClose={closeRecap}
          onPerson={(pid) => {
            closeRecap();
            // Игра ещё грузится — карточку попросим, когда страница игры откроется (onLoad выше)
            if (loaded) post({ type: 'rpg:whois-card', id: pid });
            else cardRef.current = pid;
          }} />
      )}
      {galleryOn && box && (
        <Suspense fallback={null}>
          <GameGallery key={gallery.pid} game={game} t={t} initialWho={gallery.pid ? { pid: gallery.pid, cast: gallery.cast } : null} container={box} overGame
            paused={gallery} onClose={() => closeGalleryRef.current()} />
        </Suspense>
      )}
      {exitAsk && <ExitNote game={game} t={t} lang={lang} onDone={noteDone} leaveRef={noteLeaveRef} hidden={locked} />}
      {crash && (
        <GameCrash
          t={t} crash={crash} hang={crash.hang || null} before={before} canResume={!!point} place={point?.name || ''}
          onRestart={() => reopen(null)} onResume={() => reopen(launchPoint(point))} onLeave={() => finishRef.current()}
        />
      )}
    </div>
  );
};

export default GameFrame;
