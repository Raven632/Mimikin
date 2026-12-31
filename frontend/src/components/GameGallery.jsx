import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { useLayer } from '../layers';
import { useKeydown } from '../useKeydown';
import { useCoversHidden } from '../coversHidden';
import { errorText, httpError } from '../apiError';
import { saveFav } from '../favSave';
import { Lost, loadPicture, usePictureRetry, whyNot } from '../galleryNet';
import { uniqueKeys } from '../uniqueKeys';
import { reloadOnce } from '../chunkReload';
import PictureNote from './PictureNote';
import StateView from './StateView';
import MimicLoader from './MimicLoader';
import { hiddenTagOf, useHidden, veilOf } from '../hiddenTags';
import RetryImg from './RetryImg';
import BrandMark from './BrandMark';
import DeviceThumb from './DeviceThumb';
import SoundRoom from './SoundRoom';
import SceneView from './SceneView';
import ScenePick from './ScenePick';
import BarChoose from './BarChoose';
import { VideoSeek, FrameSeek } from './VideoSeek';
import { useVideoControl } from '../videoControl';
import SceneList from './SceneList';
import SceneCast from './SceneCast';
import LookPick from './LookPick';
import { lookErrText, lookSets, useLookPick } from '../lookPick';
import { TagStrip, TagPanel, TagPicked } from './PictureTags';
import { useRigCovers } from './rigCapture';
import { HelpMark } from './Help';
import { useHelp } from '../useHelp';
import { IconClose, IconChevronLeft, IconChevronRight, IconHeart, IconHeartLine, IconExpand, IconSound, IconMute, IconPlay, IconPause, IconShuffle, IconTalk, IconFilm, IconLoop, IconFork, IconTag, IconSimilar, IconFillHeight, IconScene, IconHanger, IconSlides, IconDrift, IconSend, IconClock, IconBan, IconSearch, IconSliders } from './icons';
import { CANVAS_PIC, hasSound, SPEEDS, readSpeed, writeSpeed, STEPS, readStep, writeStep, shuffled, useZoom, useGalleryImage, readSpineCover, sceneRows, readTagsOn, writeTagsOn, useTagIndex, rowFiles, hasTags, tagCounts, similarPictures, useAutoHide, pixelFit, useFill } from '../galleryView';
import { readGalleryAt, writeGalleryAt, albumAt, frameOf } from '../viewResume';
import { containIn } from '../sceneFold';
import { keyName, TECH_NAME } from '../keyName';
import { flash } from '../pulse';
import { useFoundEvents, rowEvent, useNoSpoilers, useGameLock, setGameSpoil } from '../foundScenes';
import { castGroups, lockOf, switchOf } from '../peopleView';
import { reducedMotion } from '../windowFly';
import { useSceneTitles, sceneMatches } from '../sceneTitles';
import { isOwner } from '../me';
import { openRigLibs } from '../rigLibs';
import { confirmDialog } from '../confirm';
import SearchBox from './SearchBox';
import { FiltersSheet } from './FindFilters';
import { tipOf } from '../richTip';
import useDone from '../useDone';
import DoneMark from './DoneMark';
import HelpLine from './HelpLine';
import TileCap from './TileCap';
import FilmBar from './FilmBar';
import { useFilmOn, setFilmOn, useGallerySound, setGallerySound, useFilmMotion, useFilmSound, nextFilmIn, sceneOfFrame, FILM_FADE_MS } from '../film';
import { useLookMark, tasteMark } from '../tasteLog';
import { FRAME_PICKS } from '../framePicks';
import { useFadeEdges } from '../fadeEdges';
import { useKeepAwake } from '../keepAwake';
import { useBrokenMark } from '../brokenFrame';
import ViewerMore from './ViewerMore';
import { BAR_PHONE, fitBar, nextStep, wordW, ICON_W } from '../viewerBar';
import { useMedia } from '../useMedia';
import { flyIn, flyOut, tileRect } from '../viewerFly';
import { useTabInk, useFadeOnChange } from '../tabInk';
import { playLength, frameAt, delayAt, posOf, timingOf, clipCount, clipView, clipOf, RETRY_MS } from '../animTiming';
import { enterAt, stepTo, playsAt } from '../galleryStep';
import { live, deviceOn, useDeviceViewer, rememberGame, makeStill, deviceFailed, markFailed, useDeviceStill, makePlayer, asPicture } from '../galleryDevice';
import { bakeAhead } from '../blurBake';
import { animLinks, animCover, cgHidden } from '../animStill';
import { nearMap, stackTiles, wallAt } from '../nearStack';
import { galleryUrl, rigCoverUrl } from '../apiUrl';
// Набор Spine играет рантайм самой игры в рамке на адресе игр (rigFrame.js): мост грузится, только когда открыли такую анимацию
// Модель Live2D — так же: проигрыватель игры в своей рамке, мост грузится, когда открыли такой альбом.
// Файл не открылся (пропала сеть, сайт обновили, а вкладка старая) — не белый экран, а строка с кнопкой: RigLost сообщает просмотру.
// lazy помнит и неудачу — «Ещё раз» заводит новые (rigParts)
const RigLost = ({ onFail }) => { useEffect(() => { onFail('chunk'); }, []); return null; }; // eslint-disable-line react-hooks/exhaustive-deps
const rigLoad = { spine: () => import('./SpineView'), live2d: () => import('./Live2DView') };
const rigParts = () => ({ spine: lazy(() => rigLoad.spine().catch(() => ({ default: RigLost }))), live2d: lazy(() => rigLoad.live2d().catch(() => ({ default: RigLost }))) });
let rigNow = rigParts();
// «Дальше похожие» — слой поверх просмотра, и кадр, на котором его остановили, открывается в альбоме своей игры: тем же окном
// (сам себя ленивым импортом: модуль уже загружен, а цикла импортов нет)
const DriftView = lazy(() => import('./DriftView'));
const GameGalleryAgain = lazy(() => import('./GameGallery'));

const PAGE = 48;
// Два уровня: раздел («Картинки», «Сцены», «Звуки») и чипы внутри него. «Сцены» и «Диалоги» — плитки сцен
// (SceneList) в той же сетке, что и альбомы; чипы «Картинок» — альбомы по виду. Первый чип — CG: книга картинок игры
const SCENE_TABS = ['scenes', 'dialogue'];
const PIC_TABS = ['cg', 'animation', 'video', 'portrait', 'backdrop', 'all', 'engine'];
const FPS = 8;
// Телефон, стоя и лёжа: шапка — одной строкой. Лёжа узнаём по пальцу: низкое окно на компьютере остаётся как было
const HEAD_PHONE = `${BAR_PHONE}, (max-height: 500px) and (pointer: coarse)`;
// Ширина затухания у края ряда разделов — та же, что в gallery.css (.gallery-row .gallery-sources)
const TAB_FADE = 28;
const NO_ROWS = [];
// Сколько кадров анимации грузим вперёд. Раньше было 24: сотни PNG, которые сервер склеивает из слоёв, разом вешали
// вкладку на секунды; 8 при темпе игры — запас больше секунды
const PRELOAD = 8;
// Сколько кадров ждём раскодированными, прежде чем сдвинуть анимацию дальше: она не должна спотыкаться о следующий
const LEAD = 3;
// Варианты открытого CG грузим заранее — по стольку в каждую сторону от открытого (в альбоме бывают сотни кадров)
const VARIANTS = 6;
// Варианты открытого CG для подгрузки: до k в каждую сторону, ближние первыми, по ходу листания (dir) раньше, чем назад
const near = (files, at, k, dir) => Array.from({ length: k }, (_, d) => [files[at + dir * (d + 1)], files[at - dir * (d + 1)]]).flat().filter(Boolean);
// Плитки первого экрана грузятся сразу, без loading=lazy: иначе сетка собиралась бы на глазах
const FIRST = 12;
// Что во вкладке: «Всё» — файлы игры без стандартных ресурсов движка (у них своя вкладка); «Анимации» — ещё и
// покадровые (кадры подряд, играют сами), из любых разделов. В CG альбом, который — кадр анимации той же сцены (animStill.js),
// показан самой анимацией: она играет с его плитки
const tabAlbums = (albums, key) => {
  const list = albums.filter((a) => {
    // Диалоги — не картинки: их нет ни в «Всё», ни в других вкладках с альбомами
    if (key === 'all') return a.kind !== 'engine' && a.kind !== 'dialogue';
    if (key === 'animation') return a.kind === 'animation' || (a.anim && a.kind !== 'engine');
    // Покадровая анимация живёт во вкладке «Анимации», не в CG, персонажах и фонах
    return a.kind === key && !a.anim;
  });
  if (key !== 'cg') return list;
  const { stills } = animLinks(albums);
  return stills.size ? list.map((a) => stills.get(a) || a) : list;
};
// Темп раскадровки из событий — от сервера (по паузам в событии)
const fpsOf = (a) => (a?.anim ? a.fps || FPS : FPS);
// Ролик — плеером, а не картинкой (сервер отдаёт его отдельно, с перемоткой)
const isVideo = (f) => /\.(webm|mp4|m4v|ogv)$/i.test(f || '');
// Имя сцены — последняя часть ключа альбома; «#loop», «#parts» и подобное — пометки сервера (петли и части
// отдельно), а не имя. Имя события «#693» остаётся (keyName.js): подпись плитки его прячет как служебное (TECH_NAME)
const sceneName = keyName;
// Набор Spine или модель Live2D: кадр альбома — движение, играет canvas; обложку плитки снимает первый просмотр
const isRig = (a) => !!(a.spine || a.live2d);
// Событие сцены для «Как открыть» (UnlockHint): у альбома события — со страницей (m12e3p1), иначе как в «Пути»
const EV = /^(?:m\d+e\d+(?:p\d+)?|ce\d+)$/;
const unlockOf = (r) => { const ev = rowEvent(r); const full = r.album.scenes?.[r.n]?.ev || r.album.ev; return ev && EV.test(full || '') ? full : ev; };
// Поле поиска по сценам — когда их столько, что глазами уже не найти, или есть названия, по которым искать
const SEARCH_FROM = 12;

const api = galleryUrl;

// Галерея из файлов игры (сервер: services/gallery.js). Альбомы — в порядке игры.
// Вкладки: CG (и кадры, склеенные из слоёв: основа, лицо, одежда), анимации (GIF, APNG, WebP — движутся
// сами), видео (ролики из movies/ и те, что плагины кладут в img/), персонажи в полный рост, фоны и всё
// подряд (со слоями, из которых игра собирает CG, и интерфейсом). Альбом — одна сцена со всеми
// вариантами и кадрами: листается подряд, за последним кадром — следующий альбом; кадры можно
// проиграть, как анимацию. Сетка догружается сама при прокрутке. Сердечко — в «Избранное» (FavoritesGallery):
// лучшее из разных игр одним альбомом.
// Подпись клетки в сетке движений Live2D: число из имени (emotion_120 — «120», m-17 — «17», idle_02_50 — «02_50»),
// а если цифр в имени нет — само имя
const motionCell = (name) => (name.match(/\d[\w-]*$/) || [name])[0];
// Поле поиска нужно только моделям со словесными именами (angry, happy, idle): у номерных поиск — это набор цифр, а сетка
// и так видна целиком. Словесных — больше половины и список не короткий
const wordMotions = (motions) => motions.length > 12 && motions.filter((m) => !/\d/.test(m[0])).length * 2 > motions.length;

// from — плитка в Ленте или Поиске, с которой открыт кадр (direct): просмотр вырастает из неё и уходит обратно (viewerFly.js).
// initialScene — пришли из поиска по репликам: { key, n, stop, text, lang } — плеер сразу на этой реплике (SceneView, at0).
// initialWho — пришли из ленты сцен человека в «Кто есть кто» (PeoplePanel): { cast: [его подписи в ряду «Кто в сцене»], row?, play? } —
// раздел «Сцены» с ним в ряду; row («ключ альбома\nn») — ещё и плеер этой сцены, как нажатие её плитки; play — «Смотреть подряд» сразу.
// Вместо подписей бывает ключ человека { pid, cast? }: его подписи — из ответа /cast (who: подпись → ключ) и те, что прислала игра (cast)
// «Её сцены» из карточки в самой игре (GameFrame): container — рамка игры, галерея рисуется в ней (overGame) и лежит над игрой, а не
// под рамкой; «Звуков» нет (звук игры на паузе, память телефона), сверху тусклая строка paused — { name, line }: на чём игра стоит.
// persons (Map ключ → { name, gender, met }) и onPerson(ключ) — окно игры (GameModal): у ряда «Кто в сцене» ссылка на страницу выбранного
// человека. В рамке игры их нет: окно игры лежит под рамкой, ссылка увела бы из игры
const GameGallery = ({ game, t, onClose, initialFile = '', initialAlbum = '', initialScene = null, initialTag = '', initialWho = null, direct = false, from = null, container = null, overGame = false, paused = null, persons = null, onPerson = null, onSendFrame = null }) => {
  const help = useHelp();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  // Открыли не за конкретным кадром (поиск, лента, «Кто есть кто», окно игры), а саму галерею: она встаёт на раздел и чип, где её закрыли
  // в прошлый раз, а над сеткой — «Дальше с кадра …» (viewResume.js)
  const openedPlain = !initialFile && !initialScene && !initialTag && !initialWho && !direct && !overGame;
  const [memo] = useState(() => (openedPlain ? readGalleryAt(game.id) : null));
  const [tab, setTab] = useState(memo ? memo.tab : null);       // чип раздела; null — первый непустой
  const [shown, setShown] = useState(PAGE);
  const [view, setView] = useState(null);      // { album, index } — открытая картинка
  const [tagSel, setTagSel] = useState(initialTag ? [initialTag] : []);      // выбранные теги: в сетке и в сценах — только то, где есть все (TagPanel)
  const [tagNot, setTagNot] = useState([]);      // теги «без этого»: таких кадров и сцен нет
  const [tagPanel, setTagPanel] = useState(false);
  // Прокрутили ниже шапки — вверху остаётся одна строка (название, раздел и чип, закрыть); сама шапка при этом не меняется
  // и не двигает плитки: узкая строка — отдельный слой (.gallery-mini)
  const [scrolled, setScrolled] = useState(false);
  const [tagHidden, setTagHidden] = useState(null);   // скрытые теги, если их только что поменяли; null — как пришли с тегами игры
  const tagBtn = useRef(null);
  const [tagsOn, setTagsOn] = useState(readTagsOn);   // теги под картинкой в просмотре (кнопка «Теги»)
  const viewOpen = useRef(false);
  useEffect(() => { viewOpen.current = !!view; }, [view]);
  const [playing, setPlaying] = useState(false);
  const seekHold = useRef(null);   // анимацию тянут по полосе: шла ли она до этого (после отпускания пойдёт дальше)
  // Плеер сцены (SceneView) поверх просмотра: { album, n } — альбом и номер сцены (у альбомов со сценами-гостями их несколько).
  // Из вкладок «Сцены» и «Диалоги» — ещё title и, если «Смотреть подряд», at: номер строки (конец сцены ведёт к следующей)
  const [scene, setScene] = useState(null);
  // Выбор сцены: { at, anim, list } — у какого кадра открыли и список [{ t, n }]; сменился альбом или кадр — выбор уже не наш.
  // Анимация меняет кадры сама, и список закрывался бы, не успев показаться: у неё место — альбом и круг
  const [picked, setPicked] = useState(null);
  const pickAt = (anim) => `${view.album}:${view.clip || 0}:${anim ? '' : view.index}`;
  const pick = picked && view && picked.at === pickAt(picked.anim) ? picked.list : null;
  const setPick = (list, anim = false) => setPicked(list && { at: pickAt(anim), anim, list });
  // Кадр или альбом сменился (стрелки, показ, перемешивание): выбор закрыт насовсем, а не прячется до возврата на тот же кадр
  if (picked && !pick) setPicked(null);
  const watchRef = useRef(null);
  // «Скрыть обложки» касается и этого окна (оно рисуется в body, вне страницы с этим классом)
  const hidden = useCoversHidden();
  const touch = useRef(null);
  // Звук петель, скорость анимаций и секунды показа: выборы общие для всех игр и помнятся (galleryView.js)
  const sound = useGallerySound();
  const toggleSound = () => setGallerySound(!sound);
  // Свой плеер ролика (заставка, сцена со звуком): пауза, звук и перемотка вместо системных <video controls>
  const [attachVideo, vid] = useVideoControl();
  const [speed, setSpeed] = useState(readSpeed);
  const nextSpeed = () => setSpeed((v) => { const next = SPEEDS[(SPEEDS.indexOf(v) + 1) % SPEEDS.length]; writeSpeed(next); return next; });
  // Показ с таймером — как в «Избранном» (FavoritesGallery)
  const [show, setShow] = useState(false);
  // Кадры, которые владелец убрал как «собран неправильно» (services/brokenFrames.js): показ их пропускает
  const [broken, setBroken] = useState(() => new Set());
  useEffect(() => {
    let alive = true;
    fetch(`/api/pictures/broken?game=${encodeURIComponent(game.id)}`).then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (alive && Array.isArray(j?.files) && j.files.length) setBroken(new Set(j.files)); }, () => {});
    return () => { alive = false; };
  }, [game.id]);
  const [seconds, setSeconds] = useState(readStep);
  const pickSeconds = (s) => { setSeconds(s); writeStep(s); };
  const more = useRef(null);
  const [onView, setOnView] = useState('');       // открытый кадр уже на экране (файл или canvas:альбом): только теперь очередь соседей
  // Картинки готовит это устройство (Настройки, galleryDevice.js) — выбор на всё время окна
  const [dev] = useState(deviceOn);
  useDeviceViewer(dev);
  // Анимации, которые плеер устройства не доиграл: их кадры идут по одному, как без холста
  const [animBroken, setAnimBroken] = useState(() => new Set());
  // Анимация (или показ вариантов) встала: кадры не приходят — { of: на каком месте, why } (galleryNet.js). Место сменилось — уже не о нём
  const [animLost, setAnimLost] = useState(null);
  const [, setRedo] = useState(0);                  // картинка устройства не открылась: отрисовать заново — уже с сервера
  // Модель Live2D в просмотре: повтор движения, выражение (-1 — без него; у каждой модели свои), не открылась ли
  const [l2dLoop, setL2dLoop] = useState(true);
  const [l2dExp, setL2dExp] = useState({ key: '', i: -1 });
  const [modelFailed, setModelFailed] = useState('');
  const [rigWhy, setRigWhy] = useState(''); // почему набор Spine или модель Live2D не играет (rigFrame.js): none — проигрывателя нет ни в игре, ни среди загруженных, isolation — игры без своего адреса, chunk — не загрузился наш мост (RigLost)
  const [rigs, setRigs] = useState(rigNow);
  // Что выбрал человек: раздел. Пока не выбрал — сам (см. section ниже)
  const [secPick, setSecPick] = useState(memo?.sec || null);
  const [fullSrc, setFullSrc] = useState('');     // адрес картинки, которая в просмотре догрузилась целиком
  // Оглавление: строится при первом открытии — спрашиваем, пока не будет готово
  const jumped = useRef(false);
  const retryOnce = useRef(false);
  useEffect(() => {
    let alive = true;
    let timer = null;
    // «Повторить» после сбоя сборки: сервер снимает паузу только на один запрос с retry=1
    const url = () => {
      const q = retryOnce.current ? '?retry=1' : '';
      retryOnce.current = false;
      return `/api/gallery/${encodeURIComponent(game.id)}${q}`;
    };
    const load = () => fetch(url())
      .then((r) => r.json().then((d) => { if (!r.ok) throw httpError(r, d); return d; }))
      .then((d) => {
        if (!alive) return;
        // Версия и ключ картинок — режиму «это устройство» (galleryDevice.js), до первой картинки
        if (d.state === 'ready') rememberGame(game.id, d);
        setData(d);
        if (d.state !== 'ready') timer = setTimeout(load, 1000);
        // Пришли из поиска по картинкам (initialFile): оглавление готово — открыть альбом с этим кадром, один раз
        else if (initialFile && !jumped.current) {
          jumped.current = true;
          // Плитки сцен — без своих картинок: в них файл не найти; альбом открываем в «Картинках»
          for (const key of PIC_TABS) {
            const list = tabAlbums(d.albums, key);
            // Кадр бывает в нескольких альбомах: из карточки игры («Из игры») приходит ещё и ключ альбома (initialAlbum)
            const own = initialAlbum ? list.findIndex((a) => a.key === initialAlbum && a.files.includes(initialFile)) : -1;
            const i = own >= 0 ? own : list.findIndex((a) => a.files.includes(initialFile));
            if (i >= 0) {
              // Альбом из кругов показывается по одному: кадр ищем в его кругах, а не в склеенном списке
              const at = clipOf(list[i], initialFile);
              setSecPick('pics'); setTab(key); setPlaying(!!list[i].anim);
              setView(at ? { album: i, index: at.index, clip: at.clip } : { album: i, index: list[i].files.indexOf(initialFile) });
              break;
            }
          }
        }
        // Пришли из поиска по репликам: раздел «Сцены», вкладка сцены и плеер на найденной реплике, один раз. Название — как у
        // плитки (sceneRows); галерею с тех пор пересобрали и сцены нет — просто галерея
        else if (initialScene && !jumped.current) {
          jumped.current = true;
          const album = d.albums.find((a) => a.key === initialScene.key && a.script);
          if (album) {
            const talk = album.kind === 'dialogue';
            const row = sceneRows(d.albums, talk).find((r) => r.album === album && r.n === initialScene.n);
            setSecPick('scenes');
            setTab(talk ? 'dialogue' : 'scenes');
            setScene({ album, n: initialScene.n, title: row?.title || '', from: initialScene.stop, fromText: initialScene.text, lang0: initialScene.lang });
          }
        }
        // Пришли из «Кто есть кто»: раздел и вкладка «Сцены»; человека в ряду и плеер — ниже, когда придут ряд имён и названия
        else if (initialWho && !jumped.current) {
          jumped.current = true;
          setSecPick('scenes');
          setTab('scenes');
        }
      })
      .catch((e) => { if (alive) setError(errorText(t, e)); });
    load();
    return () => { alive = false; clearTimeout(timer); };
  }, [game.id, t, reload]); // eslint-disable-line react-hooks/exhaustive-deps

  // Звуки игры (вкладка «Звуки»): список отдельным запросом — он не зависит от сборки оглавления картинок
  const [sounds, setSounds] = useState(null);
  useEffect(() => {
    if (overGame) return undefined;
    let alive = true;
    fetch(`/api/gallery/${encodeURIComponent(game.id)}/sounds`).then((r) => (r.ok ? r.json() : null)).then((d) => { if (alive && d?.count) setSounds(d); }).catch(() => {});
    return () => { alive = false; };
  }, [game.id, overGame]);

  const ready = data?.state === 'ready';
  // Плитки «Сцен» и «Диалогов»: одни и те же для числа на чипе и для сетки
  const sceneTabs = useMemo(() => (ready ? { scenes: sceneRows(data.albums, false), dialogue: sceneRows(data.albums, true) } : { scenes: [], dialogue: [] }), [data, ready]);
  // Альбом из нескольких кругов в сетке — плитка на круг, и число на вкладке — по плиткам
  const count = (key) => (!ready ? 0 : SCENE_TABS.includes(key) ? sceneTabs[key].length : tabAlbums(data.albums, key).reduce((n, a) => n + (clipCount(a) || 1), 0));
  // Разделы: пустые скрыты. Пока оглавление строится, показываем «Картинки» (их число ещё неизвестно)
  const picChips = PIC_TABS.filter((k) => count(k) > 0);
  const sceneChips = SCENE_TABS.filter((k) => count(k) > 0);
  const found = [
    (!ready || picChips.length > 0) && { key: 'pics', n: ready ? count('all') : null },
    sceneChips.length > 0 && { key: 'scenes', n: count('scenes') + count('dialogue') },
    sounds && { key: 'sounds', n: sounds.count },
  ].filter(Boolean);
  // Совсем пусто — всё равно «Картинки», чтобы было где сказать «картинок нет»
  const sections = found.length ? found : [{ key: 'pics', n: null }];
  const hasSection = (k) => sections.some((x) => x.key === k);
  // Сам открывается: «Картинки» (если есть CG); иначе «Сцены»; иначе первый непустой
  const auto = !ready || count('cg') > 0 ? 'pics' : hasSection('scenes') ? 'scenes' : sections[0].key;
  const section = secPick && hasSection(secPick) ? secPick : auto;
  const chips = section === 'pics' ? picChips : section === 'scenes' ? sceneChips : NO_ROWS;
  // Чип раздела: выбранный, а нет такого (сменили раздел) — первый непустой; в пустой игре — «Всё» с сообщением
  // Шаблонной строкой — иначе компилятор React принимает её за часть массива чипов и отказывается от оптимизации
  // Сам открывается чип, где больше всего (CG, анимации, ролики): у игры, где главное — анимации, не на почти пустом CG
  // CG уступает, только если другого заметно больше (в полтора раза): у игры с 78 CG и 82 анимациями открываем всё же CG
  const top = section === 'pics' ? ['cg', 'animation', 'video'].filter((k) => chips.includes(k)).sort((a, b) => count(b) - count(a))[0] : undefined;
  const lead = top && top !== 'cg' && chips.includes('cg') && count('cg') * 1.5 >= count(top) ? 'cg' : top;
  const current = section === 'sounds' ? 'sounds' : `${chips.find((k) => k === tab) || lead || chips.at(0) || 'all'}`;
  const inScenes = section === 'scenes';
  // Телефон: разделы и закрыть — одной липкой строкой (headRow). У «Сцен» в ней ещё лупа и «Фильтры», а всё остальное — в листе (headList):
  // шапка занимала 60 % экрана. У других разделов их ряды стоят под строкой, как раньше
  const phoneHead = useMedia(HEAD_PHONE);
  const sheetHead = phoneHead && inScenes;
  // Кто в сценах (ряд имён над плитками): отдельным запросом, когда оглавление готово и сцены есть. Нет ответа — ряда нет,
  // подписи плиток — из оглавления
  const hasScenes = sceneChips.length > 0;
  const [cast, setCast] = useState(null);
  useEffect(() => {
    if (!ready || !hasScenes) return undefined;
    let alive = true;
    // Не ответил — тоже ответ (ряда нет): из «Кто есть кто» ждут именно его, прежде чем открыть плеер. lang — имена людей так, как их
    // пишет «Кто есть кто» (shown)
    fetch(`/api/gallery/${encodeURIComponent(game.id)}/cast?lang=${encodeURIComponent(t.lang_id)}`).then((r) => (r.ok ? r.json() : null)).then((d) => { if (alive) setCast({ id: game.id, ...d }); })
      .catch(() => { if (alive) setCast({ id: game.id }); });
    return () => { alive = false; };
  }, [game.id, ready, hasScenes, t.lang_id]);
  const castTab = inScenes && cast?.id === game.id ? cast[current] || null : null;
  // Чьи подписи ряда: cast.who от сервера, а чего в нём нет — по людям окна (persons): подпись — его подпись в ряду (cast) или его имя,
  // и такой человек один («Мать» двух разных людей — ничья). Сервер присылает who только вместе с переведёнными именами: у английской
  // игры по-английски и у игры, чьи имена ещё не разобраны, его нет — а ссылка на страницу и склейка чипов нужны и там
  const whoBy = useMemo(() => {
    if (!persons?.size || cast?.id !== game.id) return cast?.who;
    const out = { ...cast.who };
    const list = [...persons];
    for (const [label] of ['scenes', 'dialogue'].flatMap((k) => cast[k]?.names || [])) {
      if (out[label]) continue;
      const low = label.toLowerCase();
      const hit = list.filter(([, p]) => p.cast?.includes(label) || String(p.name || '').toLowerCase() === low);
      if (hit.length === 1) out[label] = hit[0][0];
    }
    return out;
  }, [persons, cast, game.id]);
  // Ряд именами «Кто есть кто» на языке человека: написания одного человека — одним чипом (peopleView.castGroups)
  const shownName = (x) => cast?.shown?.[x] || x;
  const groups = useMemo(() => (castTab?.names ? castGroups(castTab.names, castTab.rows, cast?.shown, whoBy) : null), [castTab, cast, whoBy]);
  // Выбранные имена (номера в ряду) — вместе с игрой и вкладкой, для которых их выбрали: другая вкладка или раздел — снова «Все».
  // В ряду выбирают одно; несколько — только из «Кто есть кто»: там одного человека игра пишет двумя написаниями
  const whoAt = `${game.id}|${section}|${current}`;
  const [whoOf, setWhoOf] = useState({ at: '', i: null });
  // Ушли с вкладки — выбор забываем сразу (во время отрисовки, как велит React): вернулись — снова «Все»
  if (whoOf.at && whoOf.at !== whoAt) setWhoOf({ at: '', i: null });
  const who = whoOf.at === whoAt && whoOf.i?.every((k) => castTab?.names?.[k]) ? whoOf.i : null;
  // i — номер чипа ряда: выбираются все подписи его имени
  const pickWho = (i) => { setOnly(null); setWhoOf({ at: whoAt, i: i === null ? null : groups?.[i]?.idx || [i] }); setShown(PAGE); };
  const whoChips = who && groups ? groups.map((g, gi) => (g.idx.some((k) => who.includes(k)) ? gi : -1)).filter((gi) => gi >= 0) : null;
  // Из «Кто есть кто» (initialWho): ряд имён пришёл — выбираем все подписи человека, что есть в ряду: у склеенного написания они в ряду
  // порознь, а «Все сцены с ней» и «ещё N» считают сцены обеих; подписей нет (ряд пересчитали) — «Все». Дальше ждёт только плеер (row)
  const [want, setWant] = useState(initialWho);
  const wantsCast = !!(want?.cast || want?.pid);
  // «Смотреть подряд» с чипом «с кем» на её странице (initialWho.keys): только сцены этого списка, пока человек сам не выбрал другое имя в ряду
  const [only, setOnly] = useState(() => (initialWho?.keys ? new Set(initialWho.keys) : null));
  if (wantsCast && inScenes && cast?.id === game.id) {
    const names = castTab?.names || [];
    const mine = names.map(([name], i) => ((want.pid && whoBy?.[name] === want.pid) || want.cast?.includes(name) ? i : -1)).filter((i) => i >= 0);
    if (mine.length) setWhoOf({ at: whoAt, i: mine });
    setWant(want.row ? { row: want.row } : want.play ? { play: true } : null);
  }
  // Плитки вкладки: с выбранным именем — только его сцены (их же берут «Смотреть подряд», «Случайная» и цепочка); кто под
  // названием — из той же таблицы, что ряд (cast.w), — так имена, которые сервер научился находить, видны без пересборки
  const castRows = useMemo(() => {
    if (!inScenes) return NO_ROWS;
    const key = (r) => `${r.album.key}\n${r.n}`;
    const all = only ? sceneTabs[current].filter((r) => only.has(key(r))) : sceneTabs[current];
    if (!castTab) return all;
    // Кто под названием — теми же именами, что в ряду: «Protagonist, リゼ» и «Protagonist, Lise» — одна «Лиза»
    const wOf = (list) => (list ? [...new Set(list.map(shownName))] : null);
    return all.filter((r) => who === null || castTab.rows?.[key(r)]?.some((k) => who.includes(k))).map((r) => ({ ...r, w: wOf(castTab.w?.[key(r)]) }));
  }, [inScenes, sceneTabs, current, castTab, who, cast, only]); // eslint-disable-line react-hooks/exhaustive-deps
  // Человеческие названия сцен (sceneTitles.js) — только у вкладки «Сцены»: диалогов слишком много, а названия им не нужны.
  // Название встаёт вместо «SelfEvent12», строка о сцене — подсказкой плитки и в начале плеера
  const owner = isOwner();
  const titles = useSceneTitles(game.id, t.lang_id, ready && sceneChips.includes('scenes'), owner);
  const named = useMemo(() => {
    if (!inScenes || current !== 'scenes' || !titles.rows) return castRows;
    return castRows.map((r) => {
      const x = titles.rows[`${r.album.key}\n${r.n}`];
      return x?.t ? { ...r, title: x.t, gist: x.g || '', themes: x.th || [] } : r;
    });
  }, [castRows, titles.rows, inScenes, current]);
  // «Найдено в игре»: сцены вкладки «Сцены», что человек встретил в самой игре (по «Пути»). Считаем по всем сценам вкладки, а не
  // по отобранным; у старого оглавления события в альбоме нет — тогда ничего не показываем, чтобы не врать «0 из N»
  const foundInfo = useFoundEvents(game.id, ready);
  const foundSet = foundInfo?.set || null;
  const [noSpoil] = useNoSpoilers();
  // «Без спойлеров» закрывает игру, которую начали в Mimikin (в «Пути» есть записи), или ту, для которой режим включили руками;
  // у остальных показано всё, а над плитками — строка с предложением включить режим. Открытые вручную плитки — revealed
  const [lockedByHand, setLockedByHand, gameOpen] = useGameLock(game.id);
  const [revealed, setRevealed] = useState(() => new Set());
  const foundBase = inScenes && current === 'scenes' && !!foundSet && sceneTabs.scenes.some((r) => rowEvent(r));
  const foundShown = foundBase && (!!foundInfo.started || lockedByHand);
  const offerShown = foundBase && noSpoil && !foundShown;
  // Замок и переключатель — то же правило, что у вкладки «Кто есть кто» (peopleView.lockOf): замок этой игры, включённый руками,
  // закрывает и при выключенном общем выборе — иначе переключатель стоял бы «вкл», а сцены были открыты
  // (useMemo: иначе проверка чистоты React Compiler считает обработчики ниже вызванными во время отрисовки)
  const started = !!foundInfo?.started;
  const [locked, sw] = useMemo(() => [lockOf({ noSpoil, started, byHand: lockedByHand, open: gameOpen }), switchOf({ noSpoil, started, byHand: lockedByHand, open: gameOpen })], [noSpoil, started, lockedByHand, gameOpen]);
  const foundN = foundShown ? sceneTabs.scenes.filter((r) => foundSet.has(rowEvent(r))).length : 0;
  const foundOf = foundShown ? (r) => { const ev = rowEvent(r); return ev ? foundSet.has(ev) : null; } : null;
  // Закрыта ли плитка «Без спойлеров»: у неё не видно ни названия, ни строки о сцене, и поиск её не находит. Открыта только
  // встреченная: у альбомов без события не узнать, видел ли человек сцену, — их названия тоже спойлер
  const veiledRow = (r) => locked && !!foundOf && foundOf(r) !== true && !revealed.has(`${r.album.key}\n${r.n}`);
  // Поиск по сценам вкладки: своё у каждой вкладки, как выбранное имя
  const [findOf, setFindOf] = useState({ at: '', q: '' });
  if (findOf.at && findOf.at !== whoAt) setFindOf({ at: '', q: '' });
  const find = findOf.at === whoAt ? findOf.q : '';
  const q = find.trim().toLowerCase();
  const ownTags = useTagIndex(game.id, ready);
  const tagIndex = ownTags;
  // «Не показывать» (hiddenTags.js) в галерее игры: кадр скрыт, если разметчик видит на нём тег из списка человека, сцена — если
  // такой кадр в ней есть. «Убирать» — их здесь нет, пока не нажали «Показать здесь»: игру человек открыл сам, и спрятать насовсем
  // значило бы потерять. «Размывать» — плитка закрыта до «Показать»
  const hid = useHidden();
  const [hiddenShown, setHiddenShown] = useState(false);
  const hiddenIn = (files) => {
    if (!tagIndex || !hid.tags.length) return '';
    for (const f of files) { const hit = hiddenTagOf(tagIndex.of.get(f), hid); if (hit) return hit; }
    return '';
  };
  const hiding = hid.mode === 'hide' && hid.tags.length > 0 && !!tagIndex && !hiddenShown;
  // Выбранные теги действуют и на сцены: в сцене теги могут быть на разных кадрах
  const rows = useMemo(() => {
    const open = hiding ? named.filter((r) => !hiddenIn(rowFiles(r))) : named;
    const marked = hid.mode === 'blur' && hid.tags.length ? open.map((r) => { const veil = hiddenIn(rowFiles(r)); return veil ? { ...r, veil } : r; }) : open;
    const tagged = (tagSel.length || tagNot.length) && tagIndex ? marked.filter((r) => hasTags(rowFiles(r), tagSel, tagIndex, tagNot)) : marked;
    return q ? tagged.filter((r) => sceneMatches(r, q, veiledRow(r))) : tagged;
  }, [named, tagSel, tagNot, tagIndex, q, locked, foundSet, revealed, hid, hiding]); // eslint-disable-line react-hooks/exhaustive-deps
  // «Размывать»: закрытое до «Показать» сами не показываем. Нажатие по плитке ловит data-veil (hiddenTags.js), а «Смотреть
  // подряд», «Случайная» и «Показ» идут мимо плиток — им те же ключи, что у плиток (SceneList, сетка альбомов ниже)
  const rowClosed = (r) => !!veilOf(hid, r.veil, `scene:${r.vk || game.id}:${r.album.key}\n${r.n}`, t);
  // «Размывать»: картинка, по которой решаем, и ключ «Показать». У альбома из кругов (clips) — свои у каждого круга: картинка — первый
  // кадр круга, как на его плитке в сетке. a — альбом из baseAlbums (у подменённого круга clips уже нет)
  const veilKey = (a, clip) => {
    const k = clipCount(a) ? clip || 0 : undefined;
    return k === undefined ? [a.cover || a.files[0], `pic:${game.id}:${a.key}`] : [clipView(a, k).files[0], `pic:${game.id}:${a.key}\n${k}`];
  };
  const albumClosed = (a, clip) => { if (!a || isRig(a)) return false; const [pic, key] = veilKey(a, clip); return !!veilOf(hid, hiddenIn([pic]), key, t); };
  const openRowFrom = (from) => { for (let i = Math.max(0, from); i < rows.length; i++) if (!rowClosed(rows[i])) return i; return -1; };
  // Ряд — от двух имён; с одним — только когда в нём выбирали (пришли из «Кто есть кто»): иначе часть сцен скрыта, а вернуть «Все» нечем.
  // Нажали «Все» — ряд остаётся до ухода с вкладки, чтобы не прыгал под рукой
  // В листе «Фильтры» видны первые две строки имён, остальные за «Ещё N»: первыми — у кого сцен больше (склеенный из двух подписей чип
  // стоит в ряду на месте первой из них). castAt — номер чипа → номер в groups
  const castAt = useMemo(() => {
    const list = (groups || NO_ROWS).map((_, i) => i);
    return sheetHead ? list.sort((a, b) => groups[b].n - groups[a].n) : list;
  }, [groups, sheetHead]);
  // Один и тот же массив, пока ряд тот же: по новому SceneCast меряет чипы заново, одной строкой, — раскрытый список в листе на миг становится
  // коротким, и лист прыгал бы к началу от каждого выбранного имени
  const castNames = useMemo(() => castAt.map((i) => [groups[i].name, groups[i].n]), [castAt, groups]);
  const castRow = groups?.length >= 2 || (groups?.length && whoOf.at === whoAt)
    ? <SceneCast key={whoAt} names={castNames} total={sceneTabs[current].length} value={whoChips?.length ? whoChips.map((i) => castAt.indexOf(i)) : null} onChange={(k) => pickWho(k === null ? null : castAt[k])} t={t} lines={sheetHead ? 2 : 1} /> : null;
  // «Её страница» у ряда: выбрано одно имя, и это человек «Кто есть кто» (подписи чипа ведут к одному ключу, whoBy). Невстреченного
  // «Без спойлеров» не выдаём — ссылки нет. Переход на другой экран — строка со «›», а не кнопка в рамке
  const pagePid = onPerson && whoChips?.length === 1 ? whoBy?.[castTab?.names?.[groups[whoChips[0]].idx[0]]?.[0]] : '';
  const pageOf = pagePid ? persons?.get(pagePid) : null;
  const pageLink = pageOf && (!locked || pageOf.met) ? (
    <button type="button" className="gallery-person" onClick={() => onPerson(pagePid)}>
      {t.people.open_page[pageOf.gender] || t.people.open_page.x}<IconChevronRight />
    </button>
  ) : null;
  const inSounds = section === 'sounds' && !!sounds;
  // Вперемешку — как в «Избранном»: порядок альбомов перемешан один раз при включении
  const [order, setOrder] = useState(null);
  const baseAlbums = useMemo(() => {
    // Файлы игры — в порядке, как прислал сервер (как в игре)
    let base = ready && !inScenes ? tabAlbums(data.albums, current) : [];
    // Альбом без части кадров. all — все его кадры: по их номерам записано, какие кадры у какой сцены (scenes[].f)
    const cut = (a, files) => ({ ...a, files, all: a.all || a.files, cover: files.includes(a.cover) ? a.cover : files[0] });
    // Выбранные теги: в CG — только кадры, где есть все, обложка — первый такой кадр. Кадр анимации в CG (animStill.js) играет её
    // целиком: остаётся или уходит целиком, по тегам всех её кадров. На других вкладках у альбома размечены не все кадры (у ролика —
    // первый), он остаётся или уходит целиком
    if ((tagSel.length || tagNot.length) && tagIndex) {
      base = base.map((a) => {
        if (current !== 'cg') return hasTags(a.files, tagSel, tagIndex, tagNot) ? a : null;
        if (a.anim) return hasTags(a.files, tagSel, tagIndex, tagNot) ? a : null;
        const files = a.files.filter((f) => hasTags([f], tagSel, tagIndex, tagNot));
        return files.length ? cut(a, files) : null;
      }).filter(Boolean);
    }
    // «Не показывать» при «убирать»: по тем же правилам, что исключённый тег, — в CG уходят кадры, на других вкладках альбом целиком
    if (hiding) {
      base = base.map((a) => {
        if (current !== 'cg') return hiddenIn(a.files) ? null : a;
        if (a.anim) return hiddenIn(a.files) ? null : a;
        const files = a.files.filter((f) => !hiddenIn([f]));
        return files.length === a.files.length ? a : files.length ? cut(a, files) : null;
      }).filter(Boolean);
    }
    if (!order) return base;
    const rank = new Map(order.map((k, i) => [k, i]));
    return [...base].sort((a, b) => (rank.get(a.key) ?? 0) - (rank.get(b.key) ?? 0));
  }, [data, ready, current, inScenes, order, tagSel, tagNot, tagIndex, hid, hiding]); // eslint-disable-line react-hooks/exhaustive-deps
  // Альбом события из нескольких кругов (clips) играет по одному кругу, как игра: открытый альбом подменяем его кругом view.clip —
  // кадры, порядок, задержки, полоса, сердечко и таймеры работают с ним как с обычным альбомом. Сетка и счёт альбомов — baseAlbums
  const albums = useMemo(() => {
    const open = view ? baseAlbums[view.album] : null;
    return open && clipCount(open) ? baseAlbums.map((a, i) => (i === view.album ? clipView(open, view.clip || 0) : a)) : baseAlbums;
  }, [baseAlbums, view?.album, view?.clip]); // eslint-disable-line react-hooks/exhaustive-deps
  // Плитки сетки: у альбома из нескольких кругов — плитка на каждый круг (все анимации видно сразу, а не одной
  // плиткой «45 анимаций»). Плитка открывает альбом на своём круге, дальше ←/→ идут по кругам, как и было
  const tiles = useMemo(() => {
    const list = baseAlbums.flatMap((a, i) => {
      const n = clipCount(a);
      return n ? Array.from({ length: n }, (_, k) => ({ a, i, k, n, v: clipView(a, k) })) : [{ a, i }];
    });
    const ids = uniqueKeys(list.map((x) => (x.v ? `${x.a.key}\n${x.k}` : x.a.key)));
    return list.map((x, j) => ({ ...x, id: ids[j] }));
  }, [baseAlbums]);
  // Похожие подряд — в стопке (nearStack.js); openStacks — раскрытые. Вперемешку похожие рядом уже не стоят — там стопок нет
  const stackOf = useMemo(() => (ready && !inScenes && !order ? nearMap(data.near, data.albums) : new Map()), [data, ready, inScenes, order]);
  const [openStacks, setOpenStacks] = useState(() => new Set());
  const wallOf = (open) => stackTiles(tiles, stackOf, open, (x) => albumClosed(x.a, x.k));
  const wall = useMemo(() => wallOf(openStacks), [tiles, stackOf, openStacks, hid, tagIndex]); // eslint-disable-line react-hooks/exhaustive-deps
  // Куда поставить фокус, когда стена перестроится: { key — ключ альбома, fold — свернули }
  const stackFocus = useRef(null);
  const flipStack = (id, run, byKeys) => {
    const opening = !openStacks.has(id);
    setOpenStacks((s) => { const next = new Set(s); if (opening) next.add(id); else next.delete(id); return next; });
    // Плиток стало больше — столько же и показываем: иначе конец показанной сетки пропал бы и догружался заново
    if (opening) setShown((n) => n + run.length - 1);
    stackFocus.current = opening ? (byKeys ? { key: run[0].a.key } : null) : { fold: id };
  };
  // Свернули снизу — ряд короче на экран-другой: к стопке подводим сами, до отрисовки, и только если её не видно
  useLayoutEffect(() => {
    const to = stackFocus.current;
    stackFocus.current = null;
    const el = to && gridRef.current?.querySelector(to.fold ? `[data-stack="${CSS.escape(to.fold)}"]` : `[data-akey="${CSS.escape(to.key)}"]`);
    if (!el) return;
    el.focus({ preventScroll: true });
    const r = el.getBoundingClientRect();
    // Сверху плитку закрывает строка шапки: на компьютере узкая, на телефоне — с разделами
    if (r.top < (rootRef.current?.querySelector('.gallery-mini-here, .gallery-row')?.offsetHeight || 0) || r.bottom > window.innerHeight) el.scrollIntoView({ block: 'center', behavior: 'auto' });
  }, [wall]);
  // Где в сетке начинаются враги и крупные лица (-1 — их нет, они первые или плитки перемешаны): перед ними заголовок
  const extraAt = current === 'portrait' && !order && !wall[0]?.a.extra ? wall.findIndex((x) => x.a.extra) : -1;
  // «N скрыто» над сеткой: сцен на вкладках сцен, кадров в CG (у кадра анимации — одна плитка: она уходит целиком, cgHidden),
  // альбомов на остальных — то, что убрал список, без учёта панели «Теги»
  const hiddenHere = useMemo(() => {
    if (!hiding || !ready || inSounds) return 0;
    if (inScenes) return named.filter((r) => hiddenIn(rowFiles(r))).length;
    return tabAlbums(data.albums, current).reduce((n, a) => n + (current !== 'cg' ? (hiddenIn(a.files) ? 1 : 0) : cgHidden(a, hiddenIn)), 0);
  }, [hiding, ready, inSounds, inScenes, named, data, current, tagIndex, hid]); // eslint-disable-line react-hooks/exhaustive-deps
  // «Вперемешку» включили — значок на секунду становится отметкой: плитки переставились, но по ним одним этого не понять
  const [toolDone, markTool] = useDone();
  const toggleShuffle = () => {
    setView(null);
    setShow(false);
    if (!order) markTool('shuffle');
    setOrder(order ? null : shuffled([...new Set([...(data?.albums || []), ...albums].map((a) => a.key))]));
  };
  // Адрес миниатюры и картинки — из файлов игры
  const src = (what, f) => api(game.id, what, f);
  const devHere = dev;
  // Миниатюра под картинкой и у соседей в ленте свайпа. На устройстве — только готовая (ready=1: её нет — 204 и пустое место, а не
  // склейка на сервере, которую этот режим с него и снимает); адрес — тот же, что у плитки сетки (DeviceThumb), из кэша браузера
  const thumbOf = (f) => (devHere ? `${src('thumb', f)}&ready=1${data?.builtAt ? `&v=${encodeURIComponent(data.wv || data.builtAt)}` : ''}` : src('thumb', f));
  // Кадр, который готовит устройство: ключ «загружен» — по файлу (адрес blob: становится известен позже), иначе — по адресу сервера
  const loadKey = (f) => (devHere ? `dev:${f}` : src('image', f));
  // Обложки наборов Spine — из хранилища браузера (строки по 20 КБ): заново, когда закрыли просмотр — там могла сняться новая
  const covers = useMemo(() => new Map((inScenes ? rows.map((r) => r.album) : albums).filter(isRig).map((a) => [a.key, readSpineCover(game.id, a.key)])), [albums, rows, inScenes, game.id, view]); // eslint-disable-line react-hooks/exhaustive-deps
  // Снятое только что (фоном) — плитка обновляется сразу, не дожидаясь, пока оглавление узнает об обложке на сервере
  const [fresh, setFresh] = useState(() => new Map());
  // Обложка плитки: этот браузер → сервер (rigCover — её там уже видели) → пусто, тогда её снимет фон (useRigCovers)
  const spineCover = (a) => covers.get(a.key) || fresh.get(`${game.id}/${a.key}`) || (a.rigCover ? rigCoverUrl(game.id, a.key) : undefined);
  // Подпись плитки: «Без сцены», имя модели, название сцены, где картинки альбома показывают (label, с сервера), имя сцены; у
  // «Персонажей» и «Фонов» — всегда, именем папки. Служебные имена (EV014s, a3) не показываем: человеку они ничего не говорят
  const tileName = (a) => {
    if (a.loose) return t.gallery_loose;
    if (a.live2d?.name) return a.live2d.name;
    if (a.label) return a.label;
    const n = sceneName(a.key).replace(/\.(?:png|jpe?g|webp|gif)$/i, '');
    if (TECH_NAME.test(n) || EV.test(n)) return '';
    return a.kind === 'portrait' || a.kind === 'backdrop' || /^(scenes|events)\//.test(a.key) || isRig(a) || /\s/.test(n) ? n : '';
  };
  // Сколько в альбоме: у движений Spine и Live2D и у альбома движущихся файлов (GIF, APNG, петли) — анимаций, у роликов — роликов, иначе кадров
  const countOf = (a) => (isRig(a) || (a.kind === 'animation' && !a.anim) ? t.gallery_moves : isVideo(a.files[0]) ? t.gallery_clips : t.gallery_frames)(a.files.length);
  // Имя для чтения с экрана: «Сцена 3, 5 кадров» вместо пустой картинки
  const tileLabel = (a, i) => `${tileName(a) || t.gallery_tabs[a.anim ? 'animation' : a.kind] || t.gallery_title} ${i + 1}${a.files.length > 1 ? `, ${clipCount(a) ? t.gallery_moves(clipCount(a)) : countOf(a)}` : ''}`;
  // Фоновая съёмка — только для плиток на экране и пока нет просмотра и плеера сцены (у них свой холст WebGL)
  const shownRigs = useMemo(() => {
    const seen = new Set();
    return (inScenes ? rows.slice(0, shown).map((r) => r.album) : wall.slice(0, shown).map((x) => x.a)).filter((a) => isRig(a) && !seen.has(a.key) && seen.add(a.key));
  }, [wall, rows, inScenes, shown]);
  useRigCovers(game.id, ready ? shownRigs.filter((a) => !spineCover(a)) : [], !!view || !!scene, (key, url) => setFresh((m) => new Map(m).set(`${game.id}/${key}`, url)));

  // Избранное этой игры: какие файлы отмечены сердечком
  const [favs, setFavs] = useState(() => new Set());
  useEffect(() => {
    let alive = true;
    fetch(`/api/favorites?game=${encodeURIComponent(game.id)}`).then((r) => (r.ok ? r.json() : []))
      .then((list) => { if (alive) setFavs(new Set((Array.isArray(list) ? list : []).map((x) => x.file))); }, () => {});
    return () => { alive = false; };
  }, [game.id]);
  // anim — покадровая анимация целиком: { frames, fps }
  // Не приняли (анимация длиннее 2000 кадров, нет связи) — скажет тост; второе P, пока ответа нет, ничего не шлёт (favSave.js)
  const toggleFav = async (file, kind, anim) => {
    const on = !favs.has(file);
    if (!(await saveFav(t, on, { game: game.id, file, kind, ...anim })).ok) return;
    setFavs((prev) => { const next = new Set(prev); if (on) next.add(file); else next.delete(file); return next; });
  };

  // Сердечко открытому кадру: и кнопка, и клавиша P. Склейка «@cg/…» тоже годится (адрес по составу слоёв)
  const toggleFavNow = () => {
    const al = view ? albums[view.album] : null;
    if (!al) return undefined;
    if (!favs.has(al.anim ? al.files[0] : al.files[view.index])) flash([document.querySelector('.gallery-view .gallery-fav')]);
    // Круг из одного кадра сервер как анимацию не берёт (нужно ≥ 2 кадров) — он сохраняется картинкой
    return al.anim && al.files.length >= 2 ? toggleFav(al.files[0], 'animation', { frames: al.files, fps: fpsOf(al), ...timingOf(al) }) : toggleFav(al.files[al.anim ? 0 : view.index], al.kind);
  };

  // Прокрутили до конца сетки — показать ещё
  useEffect(() => {
    const el = more.current;
    if (!el) return undefined;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) setShown((n) => n + PAGE);
    }, { rootMargin: '600px' });
    io.observe(el);
    return () => io.disconnect();
  }, [albums, shown, rows, wall]);

  // Шаг стрелки — одно «место» (galleryStep.js): анимация из кадров целиком, круг, файл или вариант CG. enter — первое место альбома,
  // куда попадаем, листая в сторону dir (назад — последнее; анимация — с первого кадра)
  const enter = (album, dir) => enterAt(baseAlbums, album, dir);
  // Куда ведёт шаг в сторону dir (через границу альбома — в соседний); null — дальше некуда
  const target = (v, dir) => stepTo(baseAlbums, v, dir);
  // Файл на месте to (album, index, clip) — у соседнего круга альбома из кругов кадры берём из его круга
  const fileAtTo = (to) => (to.clip !== undefined ? clipView(baseAlbums[to.album], to.clip) : albums[to.album]).files[to.index];
  // dir — куда листаем (предзагрузка идёт в эту сторону); same — шаг внутри альбома: варианты одного CG меняются сразу и на месте
  const dirRef = useRef(1);
  const step = (dir) => {
    dirRef.current = dir;
    const to = view && target(view, dir);
    // Дальше некуда — ничего: лишнее нажатие у края не ставит анимацию на паузу
    if (!to) return;
    // Пришли на анимацию — играет с начала, как при открытии из сетки; на картинку — без таймера
    setPlaying(playsAt(baseAlbums, to));
    setView((v) => { const nx = v && target(v, dir); return nx ? { ...nx, same: nx.album === v.album } : v; });
  };
  // Home и End — первое и последнее место списка; анимация там играет, как после шага
  const jump = (end) => {
    dirRef.current = end ? 1 : -1;
    const to = enter(end ? albums.length - 1 : 0, end ? -1 : 1);
    setPlaying(playsAt(baseAlbums, to));
    setView(to);
  };

  // Кадры, которые браузер уже загрузил: анимация идёт по ним и ждёт, если следующий ещё не готов (кадр из слоёв сервер
  // склеивает не сразу, а в анимации их бывают сотни — без ожидания она бы мигала пустыми кадрами)
  const loaded = useRef(new Set());
  // Не пришли и после повторов: анимация идёт мимо них (прежний кадр стоит за них)
  const lost = useRef(new Lost());
  const kept = useRef([]);
  // Режим «это устройство»: файл → адрес blob: готовой картинки (для ленты свайпа — соседние кадры)
  const devUrls = useRef(new Map());
  useEffect(() => { loaded.current = new Set(); lost.current = new Lost(); kept.current = []; devUrls.current = new Map(); }, [game.id]);
  // Что грузится заранее прямо сейчас: ключ → отмена. Ушли дальше раньше, чем оно загрузилось, — обрываем (preloadAll): быстрое
  // листание иначе копило старые запросы, и открытая картинка ждала за ними
  const flying = useRef(new Map());
  useEffect(() => { const all = flying.current; return () => { for (const ctl of all.values()) ctl.abort(); all.clear(); }; }, []);
  // frames — кадры анимации: сбой сети повторяем. Соседнюю картинку, которая не пришла, спросят ещё раз, когда откроют
  const preload = (f, frames) => {
    const key = loadKey(f);
    if (flying.current.has(key) || lost.current.early(key)) return;
    const here = devHere && !deviceFailed(game.id, f);
    // На устройстве — каждый раз заново: готовый адрес отвечает сразу, а свежий — не вытеснен из памяти страницы, пока кадр рядом
    if (!here && loaded.current.has(key)) return;
    const ctl = new AbortController();
    const { signal } = ctl;
    flying.current.set(key, ctl);
    (here ? makeStill(game.id, f, { priority: 'low', signal }).then((url) => { devUrls.current.set(f, url); return url; },
      // Не вышло на устройстве — этот кадр как раньше, с сервера
      (err) => { if (err?.name === 'AbortError') throw err; return src('image', f); }) : Promise.resolve(src('image', f)))
      // Готов — когда раскодирован: показ тогда не ждёт декодера. Объекты Image держим (kept): раскодированное живёт, пока жив элемент
      .then((url) => (loaded.current.has(key) ? null : loadPicture(url, { signal, waits: frames ? undefined : [], keep: (img) => { kept.current.push(img); if (kept.current.length > 24) kept.current.shift(); } })))
      // Под H соседний кадр сразу и размыт (blurBake.js): копия в ленте свайпа берёт готовое, а не размывает на ходу
      .then((img) => { loaded.current.add(key); lost.current.delete(key); if (img) bakeAhead(img, viewRef.current?.querySelector(':scope > img:not(.gallery-layer)')); })
      // Не загрузился — не ждём его вечно: пропустим, а в следующий раз попросим снова
      .catch((err) => { if (err?.name !== 'AbortError') lost.current.add(key, err?.why); })
      .finally(() => { if (flying.current.get(key) === ctl) flying.current.delete(key); });
  };
  // Заранее — только files; остальное, что ещё грузится, обрываем, кроме открытой: её теперь ждёт экран
  const preloadAll = (files, frames) => {
    const want = new Set([...files, file].filter(Boolean).map(loadKey));
    for (const [key, ctl] of flying.current) if (!want.has(key)) { ctl.abort(); flying.current.delete(key); }
    files.forEach((f) => preload(f, frames));
  };

  // Перейти к первому кадру соседнего альбома (↑/↓, вертикальный свайп): в альбоме на 90 кадров стрелками
  // по кадрам до следующего не дойти
  // Анимация играет сама, как при открытии из сетки (open)
  const stepAlbum = (dir) => {
    const next = view ? view.album + dir : -1;
    if (next < 0 || next >= albums.length) return;
    setModelFailed(''); // плашка «модель не открылась» относится к прошлому открытию
    setPlaying(!!albums[next].anim);
    setView({ album: next, index: 0 });
  };

  // Анимация: кадры альбома по кругу — в порядке и с задержками альбома (seq, delays у Drill_up: animTiming.js), иначе подряд по
  // fps. Таймер ставится заново на каждый показ: задержка у показов своя. pos — номер показа (кадр бывает в круге не раз)
  const viewNow = useRef(view);
  useEffect(() => { viewNow.current = view; });
  const album = view ? albums[view.album] : null;
  const file = album ? album.files[view.index] : null;
  // Анимация из кадров в режиме «это устройство» — на холсте, плеером устройства (galleryWork.player): окно кадров вперёд в пределах
  // памяти, без запроса и картинки на каждый кадр. Не доиграл — этот альбом кадрами по одному, как раньше
  const onCanvas = devHere && !!album?.anim && !!file && !isVideo(file) && !isRig(album) && !animBroken.has(`${game.id}\n${album.key}`);
  useEffect(() => {
    // Анимацию на холсте ведёт плеер устройства (ниже), не этот таймер
    if (!playing || !view || onCanvas) return undefined;
    const a = albums[view.album];
    // Анимация под H стоит, как в плеере сцены: под размытием её не видно, а каждый новый кадр — новое размытие во весь экран.
    // Показ альбома по кадрам (не анимация) идёт и под H: он листает картинки, а не рисует одну
    if (hidden && a.anim) return undefined;
    const files = a.files;
    const len = playLength(a, files.length);
    // Круг из одного кадра — картинка, а анимации всё же больше одного показа
    if (len < 2) return undefined;
    const wait = (pos) => delayAt(a, pos, fpsOf(a), len) / speed;
    let timer = 0;
    // Кадр не пришёл и после повторов: на его время на экране остаётся прежний. held — показ, под которым он стоит (of — что было
    // открыто: перемотали — счёт от нового места), и row — какие пропали подряд
    let held = null;
    // Начали заново — и пропавшие из-за сети просим заново
    lost.current.again();
    const keyAt = (pos) => loadKey(files[frameAt(a, pos % len)]);
    const tick = () => {
      const v = viewNow.current;
      if (!v || v.album !== view.album) return;
      const pos = held?.of === v ? held.pos : posOf(a, v.index, v.pos);
      // Вкладка в фоне — анимация стоит: кадры всё равно никто не видит
      const again = () => { timer = setTimeout(tick, Math.min(wait(pos), RETRY_MS)); };
      if (document.hidden) { again(); return; }
      // Ждём, пока раскодированы следующие LEAD кадров (а не один): без запаса любая задержка сервера — стоп-кадр
      for (let k = 0; k < Math.min(LEAD, len); k++) {
        const f = files[frameAt(a, (pos + 1 + k) % len)];
        if (!isVideo(f) && !loaded.current.has(loadKey(f)) && !lost.current.has(loadKey(f))) { preload(f, true); again(); return; }
      }
      // Круг, который игра показывает один раз: отыграл последний показ — стоим на нём
      if (a.once && pos >= len - 1) { setPlaying(false); return; }
      const next = (pos + 1) % len;
      if (lost.current.has(keyAt(next))) {
        // Пропало подряд столько, сколько просим заранее, — это не кадр, а связь: стоим и говорим об этом. Считаем пройденные, а не
        // «впереди нет ни одного»: пока идём, впереди всегда есть только что спрошенный, и длинная анимация молчала бы
        const row = [...(held?.of === v ? held.row : []), keyAt(next)];
        if (row.length >= Math.min(len, PRELOAD) - 1) { setPlaying(false); setAnimLost({ of: v, why: lost.current.why(row) }); return; }
        held = { of: v, pos: next, row };
        // Показ не сменился — следующие кадры просим здесь, все разом: по одному каждый ждал бы своих повторов
        for (let k = 1; k < Math.min(len, PRELOAD); k++) { const f = files[frameAt(a, (next + k) % len)]; if (!isVideo(f)) preload(f, true); }
        timer = setTimeout(tick, wait(next));
        return;
      }
      const moved = { ...v, index: frameAt(a, next), pos: next };
      viewNow.current = moved;
      // Кадр сменили полосой или стрелкой, пока шёл таймер, — этот шаг не делаем: следующий пойдёт от выбранного кадра
      setView((cur) => (cur && cur.album === v.album && cur.index === v.index && cur.pos === v.pos ? moved : cur));
      timer = setTimeout(tick, wait(next));
    };
    timer = setTimeout(tick, wait(posOf(a, view.index, view.pos)));
    return () => clearTimeout(timer);
  }, [playing, view?.album, albums, speed, onCanvas, hidden]); // eslint-disable-line react-hooks/exhaustive-deps

  // Последний показанный кадр альбомов вкладки: при закрытии и в следующий раз над сеткой — «Дальше с кадра …». Картинки сайтов и
  // кадры с «Дальше похожие» не в счёт: у них свой порядок
  const [last, setLast] = useState(memo?.at || null);
  // Кадр сменился — запоминаем (во время отрисовки, как велит React: эффект с setState даёт лишний проход)
  const lastNow = openedPlain && view && !inScenes && !inSounds && album ? { tab: current, key: album.key, ...(album.ev ? { ev: album.ev } : {}), i: view.index, f: album.files[view.index], ...(view.clip ? { c: view.clip } : {}) } : null;
  if (lastNow && (last?.tab !== lastNow.tab || last.key !== lastNow.key || last.i !== lastNow.i || (last.c || 0) !== (lastNow.c || 0))) setLast(lastNow);
  // Раздел, чип и этот кадр — в хранилище: при каждом новом кадре и при закрытии галереи (вкладку без выбора человека не пишем)
  const keep = useRef(null);
  useEffect(() => { keep.current = openedPlain && ready && (secPick || tab || last) ? { sec: section, tab: current, at: last } : null; });
  useEffect(() => { if (keep.current) writeGalleryAt(game.id, keep.current); }, [last]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (keep.current) writeGalleryAt(game.id, keep.current); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // «Дальше с кадра …»: альбом, на котором закрыли, ещё есть в этой вкладке
  // Строка занимает место и пока кадр открыт (тогда невидима): закрыли просмотр — плитки не сдвигаются под глазом
  const resumeAt = last && !inScenes && !inSounds && last.tab === current ? albumAt(albums, last) : -1;
  // Выражение и ошибка помнят свой альбом: у другой модели выражение прежней не подходит, и ошибка была не о ней
  const expNow = album && l2dExp.key === album.key ? l2dExp.i : -1;
  const withSound = !!file && isVideo(file) && album.kind === 'animation' && hasSound(album.audio, file);
  // Теги есть у картинок игры (разметчик, сервер): не у роликов, наборов Spine и Live2D и не у картинок с сайтов
  const tagged = !!file && !isRig(album) && !isVideo(file);
  const loop = !!file && isVideo(file) && album.kind === 'animation';
  // Ролик под своим плеером: не петля, не Live2D и не Spine
  const plain = !!file && isVideo(file) && !loop && !album.live2d && !album.spine;
  // Анимация из кадров — своя полоса, как у ролика: где сейчас и сколько всего, тянется пальцем. Пока тянут — стоит
  const animSeek = !!file && !!album.anim && album.files.length >= 2 && !isVideo(file) && !isRig(album);
  // «Пауза / Проиграть»: кадры альбома по кругу. Анимация из кадров — с двух кадров (кнопка в панели), картинки — с трёх (строка «Ещё»).
  // Альбом движущихся файлов (GIF, APNG, петли) — нет: каждый файл и так движется, листает их «Показ»
  const canPlay = !!file && album.files.length >= (album.anim ? 2 : 3) && !isVideo(file) && !isRig(album) && !(album.kind === 'animation' && !album.anim);
  const seekFrame = (i) => { if (seekHold.current === null) { seekHold.current = playing; setPlaying(false); } setView((v) => (v ? { ...v, index: i } : v)); };
  // Пуск и пауза. Круг «один раз» стоит на последнем кадре: «Проиграть» начинает его сначала
  const togglePlay = () => {
    if (!playing && album?.once && view && posOf(album, view.index, view.pos) >= playLength(album, album.files.length) - 1) {
      setView({ ...view, index: frameAt(album, 0), pos: 0 });
      // Первый и последний показ — один файл (A B A): индекс не меняется и эффект seek не сработает, а плеер на устройстве стоит на
      // последней позиции. Ставим его на начало сами
      playerRef.current?.seek(frameAt(album, 0), 0);
    }
    setPlaying((p) => !p);
  };
  const seekDone = () => { if (seekHold.current) setPlaying(true); seekHold.current = null; };
  // Альбом сменился, пока тянули полосу (показ, закрытие): прежнее «шла ли анимация» к новому не относится
  useEffect(() => { seekHold.current = null; }, [view?.album]);
  // Покадровая анимация — в избранное целиком: первым кадром, со всеми кадрами и темпом; остальное — открытая картинка
  const favFile = album?.anim ? album.files[0] : file;

  // «Как кино» и «Дальше похожие» (film.js, DriftView): годные кадры — из /film (строгий отбор сервера, strictFrames.js). Кадры сайтов,
  // анимации, ролики, наборы Spine и Live2D и закрытые «Не показывать» в отбор не входят: кино их пропускает.
  // Строгий отбор выключен (framePicks.js): /film не спрашиваем, filmMap остаётся null — ни кино, ни цепочки
  const [filmMap, setFilmMap] = useState(null);       // { frames: Map файл → рамка лица, drift } или null — ещё не пришло
  useEffect(() => {
    if (!FRAME_PICKS) return undefined;
    let alive = true;
    fetch(`/api/gallery/${encodeURIComponent(game.id)}/film`).then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (alive && d?.frames) setFilmMap({ frames: new Map(Object.entries(d.frames)), drift: !!d.drift }); }, () => {});
    return () => { alive = false; };
  }, [game.id]);
  const filmOk = (a, f) => !broken.has(f) && !!filmMap?.frames.has(f) && !a.anim && !isRig(a) && !isVideo(f) && !albumClosed(a);
  const filmable = useMemo(() => !!filmMap && albums.some((a) => a.files.some((f) => filmOk(a, f))), [albums, filmMap, hid]); // eslint-disable-line react-hooks/exhaustive-deps
  const filmOn = useFilmOn();
  const filmActive = show && filmable && filmOn;
  const [drift, setDrift] = useState(null);           // цепочка идёт: { game, file, title, scene?, film } — кадр, с которого нажали
  const [landed, setLanded] = useState(null);         // цепочку остановили: кадр открыт в альбоме своей игры
  const canDrift = tagged && !overGame && !!filmMap?.drift && filmOk(album, favFile);
  const startDrift = () => {
    const sc = sceneOfFrame(album, view.index);
    tasteMark('similar', game.id, favFile);
    setShow(false); setPlaying(false);
    setDrift({ game: game.id, file: favFile, title: game.title || game.id, scene: sc, film: filmMap.frames.get(favFile) });
  };

  // Показ: картинка — seconds секунд, потом следующая; анимация из кадров идёт сама столько же, потом следующий альбом;
  // ролик со звуком — до конца (onEnded). За последним альбомом — снова первый
  const advance = () => {
    if (!view) return;
    // «Как кино»: идём по годным кадрам, остальные пропускаем (дошли до самих себя — как обычный показ)
    const film = filmActive ? nextFilmIn(albums, view, filmOk) : null;
    if (film) { setModelFailed(''); setPlaying(false); setView({ ...film, same: false }); return; }
    // Альбом из кругов: показ идёт круг за кругом, потом дальше
    const clips = clipCount(baseAlbums[view.album]);
    // Круг, закрытый «Размывать», показ пропускает, как и закрытый альбом
    let nextClip = (view.clip || 0) + 1;
    while (clips && nextClip < clips && albumClosed(baseAlbums[view.album], nextClip)) nextClip++;
    if (clips && nextClip < clips) { setPlaying(true); setView({ album: view.album, index: 0, clip: nextClip }); return; }
    const a = albums[view.album];
    // Убранные кадры (broken) показ пропускает; альбом, где убраны все, — как закрытый
    const okFrom = (al, i) => { while (i < al.files.length && broken.has(al.files[i])) i++; return i; };
    const step = okFrom(a, view.index + 1);
    if (!(a.anim || playing) && step < a.files.length) { setView({ ...view, index: step }); return; }
    const closed = (al) => albumClosed(al) || (!!broken.size && okFrom(al, 0) >= al.files.length);
    let next = (view.album + 1) % albums.length;
    // Закрытый «Размывать» альбом показ пропускает; закрыты все прочие — снова этот
    for (let k = 1; k < albums.length && closed(baseAlbums[next]); k++) next = (next + 1) % albums.length;
    if (closed(baseAlbums[next])) next = view.album;
    setModelFailed(''); // плашка «модель не открылась» относится к прошлому открытию
    setPlaying(!!albums[next].anim);
    setView({ album: next, index: albums[next].anim ? 0 : Math.min(okFrom(albums[next], 0), albums[next].files.length - 1) });
  };
  // Кадры анимации сменяются сами — таймер показа от них не начинается заново
  const showAt = !view ? '' : album.anim || playing ? `${view.album}${clipCount(baseAlbums[view.album]) ? `.${view.clip || 0}` : ''}` : `${view.album}/${view.index}`;

  // Следующие картинки — заранее; для анимации — следующие кадры по кругу (не весь альбом разом: в нём бывают сотни).
  // Сначала — открытая: пока её нет на экране, соседей не просим вовсе, а прежних обрываем. У браузера шесть мест на адрес, соседи
  // занимали их все, и открытая ждала (на медленной сети — секунду вместо четверти)
  useEffect(() => {
    if (!album) { preloadAll([]); kept.current = []; return; }
    if (!playing && file && !isVideo(file) && !isRig(album) && onView !== (onCanvas ? `${CANVAS_PIC}${album.key}` : file)) { preloadAll([]); return; }
    // Кадры анимации на холсте готовит плеер сам — заранее здесь только следующий альбом
    // Альбом из кругов: следом идёт следующий круг — его первые кадры
    const clipNext = clipCount(baseAlbums[view.album]) ? target(view, 1) : null;
    const ahead = clipNext && clipNext.album === view.album ? clipView(baseAlbums[view.album], clipNext.clip).files.slice(0, LEAD) : [];
    if (onCanvas) { const after = albums[view.album + 1]?.files[0]; preloadAll([after, ...ahead].filter((f) => f && !isVideo(f) && !/\.json#/.test(f))); return; }
    const dir = dirRef.current;
    const fileOf = (to) => (to ? fileAtTo(to) : null);
    const one = target(view, dir);
    const two = one && target(one, dir);
    const more = filmActive ? nextFilmIn(albums, view, filmOk) : null;
    const next = more ? [albums[more.album].files[more.index], fileOf(one), fileOf(two)]
      // Играет — кадры по кругу и первый кадр следующего места: стрелка ведёт туда, а не к следующему кадру
      : playing
      // Кадры — в порядке показа (seq): таймер ждёт именно их
      ? [...Array.from({ length: Math.min(album.files.length, PRELOAD) }, (_, k) => album.files[frameAt(album, (posOf(album, view.index, view.pos) + k) % playLength(album, album.files.length))]), ...ahead, fileOf(one)].filter(Boolean)
        // Два вперёд по ходу листания и один назад; открытый CG — со всеми вариантами сразу (они идут подряд)
        // Ближние — первыми: браузер и сервер отвечают по очереди, и следующая картинка не ждёт десяток дальних.
        // В кольце kept за раз не больше 4 + 12 вариантов < 24 — ближние в нём остаются
        : [fileOf(one), fileOf(two), fileOf(target(view, -dir)), albums[view.album + dir]?.files[0], ...(album.kind === 'cg' ? near(album.files, view.index, VARIANTS, dir) : [])].filter(Boolean);
    preloadAll(next.filter((f) => !isVideo(f) && !/\.json#/.test(f)), playing);
  }, [album, view, playing, albums, game.id, filmActive, onCanvas, onView]); // eslint-disable-line react-hooks/exhaustive-deps

  // Раскадровка анимации из событий играет сама, как GIF
  const open = (i, clip) => { setModelFailed(''); setShow(false); setPlaying(!!albums[i]?.anim); setView({ album: i, index: 0, ...(clip !== undefined ? { clip } : {}) }); };
  // direct — кадр открыт из ленты или поиска: Esc и «Назад» ведут обратно туда (на то же место), а не в сетку галереи игры
  const close = () => {
    // Из Ленты и Поиска просмотр сперва уходит в свою плитку (или гаснет), и только потом закрывается всё окно
    const leaving = viewRef.current || ghostRef.current;
    // Пока просмотр уходит, Esc, × и смахивание второй раз не закрывают: onClose звался бы дважды (слой и «назад» снялись бы лишний раз).
    // Закрывает только конец ухода — он ставит left в 'out'
    if (direct && leaving && left.current !== 'out') {
      if (left.current) return;
      left.current = true;
      flyOut(leaving, file === initialFile ? tileRect(from) : null).then(() => { left.current = 'out'; close(); });
      return;
    }
    // Фокус и прокрутка — к плитке кадра, на котором закрыли (не на «Показ» и не на ту, с которой открыли): у плитки подсказки нет
    const key = view && albums[view.album]?.key;
    const clipNow = view && clipCount(baseAlbums[view.album]) ? view.clip || 0 : undefined;
    // Кадр внутри закрытой стопки — раскрываем её: вернуться надо к нему самому
    const inStack = view && wall[wallAt(wall, view.album, view.clip)]?.stackId;
    const stacks = inStack ? new Set(openStacks).add(inStack) : openStacks;
    const at = view ? Math.max(0, wallAt(inStack ? wallOf(stacks) : wall, view.album, view.clip)) : 0;
    setPlaying(false); setShow(false); setPicked(null); setView(null);
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    if (direct) onClose();
    else if (key !== undefined) {
      if (inStack) setOpenStacks(stacks);
      // Плитка дальше подгруженных (листали кадрами далеко за первые PAGE) — сетку догружаем до неё
      if (at >= shown) setShown(Math.ceil((at + 1) / PAGE) * PAGE);
      // Два кадра: сначала слой возвращает фокус тому, кто открыл просмотр, потом (после догрузки плиток) ставим свой
      requestAnimationFrame(() => requestAnimationFrame(() => {
        const tile = document.querySelector(`.gallery-tile[data-akey="${CSS.escape(key)}"]${clipNow !== undefined ? `[data-clip="${clipNow}"]` : ''}`);
        if (!tile) return;
        tile.focus({ preventScroll: true });
        tile.scrollIntoView({ block: 'center', behavior: 'auto' });
      }));
    }
  };
  // «Дальше с кадра …»: просмотр на кадре, где закрыли в прошлый раз
  const resume = () => {
    const a = albums[resumeAt];
    setModelFailed(''); setShow(false); setPlaying(!!a.anim);
    // Альбом из кругов: кадр last.i — в круге last.c
    const clip = clipCount(a) ? Math.min(last.c || 0, clipCount(a) - 1) : undefined;
    const at = clip === undefined ? a : clipView(a, clip);
    setView({ album: resumeAt, index: Math.min(frameOf(at, last), at.files.length - 1), ...(clip ? { clip } : {}) });
  };
  // «Смотреть сцену»: у альбома со сценами-гостями — те, где играют ролик, который сейчас на экране (нет таких — все); одна —
  // сразу, несколько — выбор над кнопкой. Нажать ещё раз — убрать выбор
  const watch = (a) => {
    if (pick) { setPick(null); return; }
    const all = (a.scenes || [{ t: '', f: [] }]).map((s, n) => ({ ...s, n }));
    // У анимации кадр на экране — случайный миг: сцены — все, что играют её (у альбома из кругов — круг на экране). Номера кадров у сцен — по
    // всему альбому (all — часть кадров убрал отбор), а у круга кадры свои
    const now = new Set(a.anim ? a.files : [a.files[view.index]]);
    const files = baseAlbums[view.album].all || baseAlbums[view.album].files;
    const mine = all.filter((s) => s.f.some((i) => now.has(files[i])));
    const list = mine.length ? mine : all;
    if (list.length > 1) { setPick(list, !!a.anim); return; }
    startScene(a, list[0].n);
  };
  const startScene = (a, n) => {
    setPick(null);
    setPlaying(false);
    setShow(false);
    document.querySelectorAll('.gallery-view video').forEach((v) => v.pause());
    setScene({ album: a, n });
  };
  // Строка списка (SceneList) → плеер сразу; chain — идти дальше по списку, когда сцена кончилась
  // «Авто» в цепочке переходит на следующие сцены (плеер на каждой сцене новый), вне цепочки начинается с нуля
  const [chainAuto, setChainAuto] = useState(false);
  // Строка о сцене в плеере — только у той, что не закрыта «Без спойлеров»
  const playRow = (i, chain) => { const r = rows[i]; if (r) { if (!(chain && scene?.chain)) setChainAuto(false); setScene({ album: r.album, n: r.n, title: r.title, gist: veiledRow(r) ? '' : r.gist || '', at: i, chain }); } };
  const playRandom = () => {
    const free = rows.map((r, i) => (rowClosed(r) ? -1 : i)).filter((i) => i >= 0);
    if (free.length) playRow(free[Math.floor(Math.random() * free.length)], false);
  };
  const playAll = () => { const i = openRowFrom(0); if (i >= 0) playRow(i, true); };
  // …и плеер нажатой сцены, когда пришли названия: плеер берёт название при открытии. Среди плиток её нет — просто галерея
  if (want?.row && !wantsCast && (!(ready && sceneChips.includes('scenes')) || titles.loaded)) {
    setWant(null);
    const i = rows.findIndex((r) => `${r.album.key}\n${r.n}` === want.row);
    if (i >= 0) playRow(i, false);
  }
  // «Смотреть подряд» из «Её страницы» (initialWho.play): сцены этого человека — с первой открытой, цепочкой
  if (want?.play && !wantsCast && (!(ready && sceneChips.includes('scenes')) || titles.loaded)) {
    setWant(null);
    playAll();
  }
  const nextAt = scene?.chain ? openRowFrom(scene.at + 1) : -1;
  const nextRow = nextAt >= 0 ? () => playRow(nextAt, true) : null;
  const rootRef = useRef(null);
  const viewRef = useRef(null);
  // Кадр из Ленты или Поиска (direct), пока оглавление не пришло: вместо шапки и сетки сразу чёрный просмотр с миниатюрой нажатого кадра
  // (её адрес известен: файл и игра), полный кадр встанет на её место без скачка. Иначе на телефоне 0,1 с мелькало пустое окно «Кадры»
  const ghostRef = useRef(null);
  const left = useRef(false);        // просмотр уже уходит: второе нажатие × или Esc не запускает уход заново
  const pending = direct && !!initialFile && !ready && !error;
  // Адрес — только пока он нужен: в демо каждый адрес картинки ищется в записи, а пустой файл там не найдётся
  const ghostThumb = pending ? api(game.id, 'thumb', initialFile) : '';
  useLayoutEffect(() => {
    if (pending && ghostRef.current) flyIn(ghostRef.current, tileRect(from));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Картинка, которую надо показать: у ролика, Spine и Live2D её нет — они листаются как раньше. На экране она появляется
  // после img.decode() (shown), а на телефоне идёт за пальцем (swipe, galleryView.js)
  // Режим «это устройство»: картинку готовит браузер (useDeviceStill: адрес blob:, '' — готовит, null — не вышло: сервер). Пока готовит,
  // на экране остаётся прежний кадр, как при загрузке с сервера; у первого кадра — его миниатюра. Анимация на холсте — «картинка»
  // canvas:…: у неё нет адреса, просмотр знает только, что она на месте
  const stillFile = file && !isVideo(file) && !isRig(album) && !onCanvas ? file : '';
  const devStill = useDeviceStill(game.id, stillFile, devHere);
  const ready1 = !stillFile ? '' : !devHere || devStill === null ? src('image', stillFile) : devStill;
  // Последний готовый кадр просмотра: пока следующий готовится, на экране он (просмотр закрыли, ролик, холст — забыт)
  const [lastPic, setLastPic] = useState('');
  if (!stillFile) { if (lastPic) setLastPic(''); } else if (ready1 && ready1 !== lastPic) setLastPic(ready1);
  const holder = stillFile && !ready1 && !lastPic ? thumbOf(stillFile) : '';
  // Без картинки (ролик, холст, просмотр закрыт) — пусто сразу: lastPic в этом же проходе ещё прежний
  const wantSrc = onCanvas ? `${CANVAS_PIC}${album.key}` : stillFile ? ready1 || lastPic || holder : '';
  // Для свайпа: соседний кадр — null, если дальше некуда; '' — если там не картинка. На устройстве — готовый, иначе его миниатюра
  const neighbor = (dir) => {
    const to = view && target(view, dir);
    if (!to) return null;
    const a = albums[to.album];
    const f = fileAtTo(to);
    return isVideo(f) || isRig(a) ? '' : devHere ? live(devUrls.current.get(f)) || thumbOf(f) : src('image', f);
  };
  const { shown: imgSrc, swipe, took } = useGalleryImage(wantSrc, viewRef, {
    // Кадры анимации сменяются как в GIF, без наплыва; варианты одного CG — тоже: они уже загружены и сравнивают их на глаз
    instant: !!album && (playing || !!album.anim || (!!view.same && !filmActive)),
    fade: filmActive ? FILM_FADE_MS : undefined,
    neighbor,
    go: step,
    blocked: () => zoom.blocks(),
  });
  // Открытая картинка с сервера не пришла — ещё попытки, потом строка «Ещё раз» (galleryNet.js). У играющей анимации пропавший кадр
  // таймер обходит сам
  const fullUrl = stillFile && !playing ? src('image', stillFile) : '';
  const picTry = usePictureRetry(fullUrl && imgSrc === fullUrl ? fullUrl : '', () => setOnView(stillFile));
  const picWhy = picTry.why || (view && !playing && animLost?.of === view ? animLost.why : '');
  // «Ещё раз»: картинку — заново; то, что листалось само, — снова пускаем, и снова на этом устройстве, если шло на нём
  const picAgain = () => {
    if (picTry.why) { picTry.again(); return; }
    setAnimBroken((set) => { const next = new Set(set); next.delete(`${game.id}\n${album.key}`); return next; });
    setPlaying(true);
  };
  // Мост к проигрывателю Spine или Live2D не загрузился (RigLost): пробуем ещё раз. Браузер помнит, что файла не было, и отвечает
  // отказом сразу — тогда помогает только перезагрузка страницы; сервер молчит — перезагружать нечего. Поверх игры страницу не
  // перезагружаем (chunkReload.js), там о новой версии скажет строка рамки
  const rigAgain = async () => {
    const { key } = album;
    setModelFailed('');
    const ok = await rigLoad[album.spine ? 'spine' : 'live2d']().then(() => true, () => false);
    if (ok) { rigNow = rigParts(); setRigs(rigNow); return; }
    if ((await whyNot('/')) === 'bad') reloadOnce(Date.now(), { getItem: () => null, setItem() {} });
    setModelFailed(key);
  };
  // Мелкий пиксель-арт — целым множителем без сглаживания (pixelFit); нарисованный кадр остаётся гладким. src — чей это размер;
  // nat и win — настоящий размер кадра и окна: по ним «Заполнить» знает, есть ли что увеличивать
  const [pix, setPix] = useState({ src: '', box: null, nat: null, win: null });
  const measure = (el, of) => {
    const v = viewRef.current;
    const win = v ? { w: v.clientWidth, h: v.clientHeight } : null;
    setPix({ src: of, box: win ? pixelFit(el, win, el.dataset.pixel === '1') : null, nat: { w: el.naturalWidth, h: el.naturalHeight }, win });
  };
  // Увеличение картинки; у играющей анимации — одно на все кадры
  // Варианты одного CG: масштаб и положение остаются (человек сравнивает детали), другой CG — снова целиком.
  // Ctrl + колесо и щипок тачпада — к курсору; простое колесо не листает и не увеличивает: тачпад иначе пролистал бы десяток кадров
  // content — где кадр внутри окна (поля сверху и снизу у широкого кадра на телефоне): сдвиг не уводит за картинку. Мелкий пиксель-арт
  // (pixStyle) занимает весь свой ящик — у него полей нет
  const zoom = useZoom(imgSrc ? (playing || album.kind === 'cg' ? `${view.album}:${album.key}` : imgSrc) : '', viewRef, {
    wheel: 'ctrl', keys: !drift && !landed, content: (el) => (el.naturalWidth && el.style.objectFit !== 'fill' ? containIn(el, el.naturalWidth, el.naturalHeight) : null),
  });
  // «Заполнить» (galleryView.js, useFill): сдвиг пальцем вбок; лицо — из рамок /film. Мелкий пиксель-арт (pixStyle) растянут сам — ему не надо
  const fill = useFill(zoom, { canFill: !!file && !isVideo(file) && !isRig(album) && !!imgSrc && !(pix.box && pix.src === imgSrc), seen: pix.src === imgSrc ? pix : null, face: filmMap?.frames.get(file) });
  // Панель прячется сама через 2,5 с без движения (galleryView.js, useAutoHide); ролик под своим плеером её держит
  const ui = useAutoHide(viewRef, { on: !!file, hold: plain });
  // Панель на телефоне — не больше пяти кнопок в одну строку (viewerBar.js), остальное в «Ещё»; на компьютере — с подписями
  const phone = useMedia(BAR_PHONE);
  const brokenMark = useBrokenMark();
  const moreBtn = useRef(null);
  const [moreOpen, setMoreOpen] = useState(false);   // открыто «⋯»: показ ждёт

  // Экран не гаснет, пока идёт показ (keepAwake.js); у показа есть свой звук только в «Как кино» со звуком
  useKeepAwake(show && !!file, !(filmActive && sound));
  // Таймер показа (кадры анимации сменяются сами — он от них заново не начинается, см. showAt)
  useEffect(() => {
    if (!show || !file || (isVideo(file) && !loop)) return undefined;
    // Скрыли (H, два пальца) или увеличили — показ в кино стоит, вернули — идёт с полного шага
    if (filmActive && (hidden || zoom.zoomed)) return undefined;
    // «Кадр собран неправильно» и другие строки «⋯» — про этот кадр: сменись он под меню, пометили бы следующий
    if (moreOpen) return undefined;
    const timer = setTimeout(advance, seconds * 1000);
    return () => clearTimeout(timer);
  }, [show, showAt, seconds, filmActive, hidden, zoom.zoomed, moreOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  // Нажатие на картинку листает вперёд, и быстрые нажатия всегда листают (так смотрят CG). Двойного нажатия для увеличения нет:
  // увеличивают Ctrl+колесо, щипок и «+»/«−». Исключение — уже увеличенная картинка: нажатие её не листает, а два подряд
  // возвращают «вписать»
  const lastTap = useRef(0);
  const pictureClick = (e) => {
    e.stopPropagation();
    // Касание, которое вернуло спрятанную панель, картинку не листает
    if (ui.firstTap()) return;
    const now = performance.now();
    const dbl = now - lastTap.current < 320;
    lastTap.current = now;
    // «Заполнить»: сдвиг пальцем вбок — это сдвиг; чистое нажатие листает, как всегда (свайп листать не может — он двигает кадр)
    if (zoom.blocks() && !(fill.on && zoom.zoomed && !zoom.moved())) { if (dbl && zoom.zoomed) zoom.reset(); return; }
    step(1);
  };
  useEffect(() => {
    if (!imgSrc) return undefined;
    const onSize = () => { const el = viewRef.current?.querySelector(':scope > img:not(.gallery-layer), :scope > canvas.gallery-canvas'); if (el?.complete) measure(el, imgSrc); };
    window.addEventListener('resize', onSize);
    return () => window.removeEventListener('resize', onSize);
  }, [imgSrc]);
  // Плеер устройства на холсте (onCanvas): свой на каждый альбом. Кадр, который он нарисовал, — номер в просмотре (полоса, счёт,
  // сердечко); номер сменили полосой или стрелкой — плеер встаёт на него. Холст уходит — его память отпускаем сразу (iPhone)
  // Холст — в ref увеличения (zoom.props.ref), как картинка
  const playerRef = useRef(null);
  const drawnAt = useRef(-1);
  const [painted, setPainted] = useState('');     // альбом, у которого на холсте уже есть кадр: миниатюра под ним больше не нужна
  useEffect(() => {
    const el = zoom.props.ref.current;
    if (!onCanvas || !(el instanceof HTMLCanvasElement)) return undefined;
    const at = view.album;
    const a = album;
    const pic = `${CANVAS_PIC}${a.key}`;
    const c = asPicture(el, pic);
    let first = true;
    drawnAt.current = -1;
    const p = makePlayer(c, game.id, {
      files: a.files, ...timingOf(a), once: a.once, fps: fpsOf(a), speed, w: a.w, h: a.h,
      // Круг «один раз» отыграл — кнопка снова «Проиграть»
      onEnd: () => setPlaying(false),
      onFrame: (i, pos) => {
        drawnAt.current = i;
        if (first) { first = false; setPainted(a.key); setOnView(pic); measure(c, pic); }
        const v = viewNow.current;
        if (!v || v.album !== at || (v.index === i && v.pos === pos)) return;
        viewNow.current = { ...v, index: i, pos };
        setView((cur) => (cur && cur.album === at ? { ...cur, index: i, pos } : cur));
      },
      // Кадры такого альбома и по одному — с сервера: на устройстве они уже не вышли (кадр больше холста iPhone, нет слоя)
      onError: (err) => {
        // Галерею ещё не собрали (/work без версии) или пропала сеть — кадры не виноваты: альбом сейчас играет сервер, но кадры не помечаем
        if (!err?.notBuilt && !err?.net) for (const f of a.files) markFailed(game.id, f);
        setAnimBroken((set) => new Set(set).add(`${game.id}\n${a.key}`));
      },
    });
    playerRef.current = p;
    p.seek(view.index);
    return () => {
      p.destroy();
      if (playerRef.current === p) playerRef.current = null;
      c.width = 0;
      c.height = 0;
    };
  }, [onCanvas, game.id, view?.album, view?.clip, album?.key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const p = playerRef.current; if (p) { if (playing && !hidden) p.play(); else p.pause(); } }, [playing, onCanvas, view?.album, view?.clip, hidden]);
  useEffect(() => { playerRef.current?.setSpeed(speed); }, [speed]);
  useEffect(() => { if (onCanvas && view && view.index !== drawnAt.current) playerRef.current?.seek(view.index); }, [view?.index]); // eslint-disable-line react-hooks/exhaustive-deps
  const pixStyle = pix.box && pix.src === imgSrc ? { width: pix.box.w, height: pix.box.h, objectFit: 'fill', imageRendering: 'pixelated' } : null;
  // Кино на этом кадре: наезд на лицо (после useGalleryImage — ему нужен слой прежнего кадра) и звук его сцены. Кадр с «Не показывать»,
  // не из отбора и без движения стоит свой шаг тихо
  const frameFilm = filmActive && !!file && filmOk(album, file);
  useFilmMotion(viewRef, { on: frameFilm && !zoom.zoomed && !hidden, face: filmMap?.frames.get(file), ms: seconds * 1000 + FILM_FADE_MS, src: imgSrc });
  const frameScene = frameFilm ? sceneOfFrame(album, view.index) : null;
  const filmSound = useFilmSound({ on: frameFilm && sound && !hidden, load: frameFilm, game: game.id, scene: frameScene, file: file || '' });
  // Журнал вкуса (tasteLog.js): кадр открыт и смотрят его, а не листают показом, цепочкой или вложенным альбомом
  useLookMark(game.id, favFile, !!file && tagged && !show && !hidden && !albumClosed(baseAlbums[view?.album], view?.clip) && !drift && !landed);
  // На весь экран — как в «Избранном» (FavoritesGallery): на компьютере кнопкой в панели, на телефоне строкой «Ещё». Там, где браузер этого
  // не умеет (iPhone), её нет совсем: панель и так гаснет сама через 2,5 с
  const fullscreen = () => {
    const el = viewRef.current;
    if (!el) return;
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    else el.requestFullscreen?.().catch(() => {});
  };
  // Стрелки и пробел — по открытой картинке. Escape закрывает сначала картинку, потом галерею:
  // это делает стопка слоёв (layers.js), слои — ниже
  useKeydown((e) => {
    // Плеер сцены поверх: стрелки и пробел — его
    if (scene || pick || drift || landed) return;
    // Выбор Live2D (BarChoose и его список) разбирает клавиши сам: ←/→ и пробел не листают альбом. В меню «Ещё» пробел и Enter — его строк
    if (e.target instanceof Element && e.target.closest('.bar-choose, .scene-pick, .viewer-more .modal-more-list')) return;
    // Полоса перемотки ролика разбирает ←/→ и пробел сама (у петли полосы нет — листаем)
    if (e.target instanceof Element && e.target.closest('.vseek')) return;
    if (view && (e.ctrlKey || e.metaKey || e.altKey)) return;
    if (view && e.key === 'ArrowRight') step(1);
    else if (view && e.key === 'ArrowLeft') step(-1);
    else if (view && (e.key === 'Home' || e.key === 'End')) { e.preventDefault(); jump(e.key === 'End'); }
    else if (view && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); stepAlbum(e.key === 'ArrowDown' ? 1 : -1); }
    // Пробел у ролика — пауза его плеера, у картинок и анимаций — проиграть кадры
    else if (view && e.key === ' ' && plain) { e.preventDefault(); vid.toggle(); }
    else if (view && e.key === ' ' && canPlay) { e.preventDefault(); togglePlay(); }
    // F — весь экран и обратно, как в плеере сцены; там, где браузер так не умеет (iPhone), клавиши нет
    else if (view && e.code === 'KeyF' && !e.repeat && document.fullscreenEnabled) { e.preventDefault(); fullscreen(); }
    // Enter на кадре со сценой — «Смотреть сцену». На кнопке, ссылке и в поле Enter — их: нажатие и так сработает
    else if (view && e.key === 'Enter' && !e.repeat && album.script && !(e.target instanceof Element && e.target.closest('button, a, input, select, textarea, [role="button"]'))) { e.preventDefault(); watch(album); }
    // P — сердечко, как «запомнить момент» в игре; по коду клавиши, чтобы работало и в русской раскладке
    else if (view && e.code === 'KeyP' && !e.repeat && !isRig(album) && !albumClosed(baseAlbums[view.album], view.clip)) { e.preventDefault(); toggleFavNow(); }
  });

  useLayer(rootRef, onClose);
  useLayer(viewRef, close, { active: !!file, focus: 'self' });

  // Чипы раздела: один непустой — ряда нет, выбирать не из чего
  const chipRow = chips.length > 1 && chips.map((k) => (
    <button key={k} type="button" role="tab" aria-selected={current === k} className={`chip${current === k ? ' active' : ''}`} onClick={() => { setTab(k); setShown(PAGE); }}>
      {t.gallery_tabs[k]} {count(k)}
    </button>
  ));
  // Ряд чипов на телефоне листается вбок: край, за которым ещё есть чипы, затухает
  const chipsRef = useRef(null);
  useFadeEdges(chipsRef, [section, chipRow ? chipRow.length : 0]);
  // Золотая черта под разделом переезжает, а сетка новой вкладки коротко проявляется (tabInk.js)
  const sourcesRef = useRef(null);
  const gridRef = useRef(null);
  // phoneHead в ключе: телефон повернули или окно сузили — ряд разделов уже другой элемент
  useTabInk(sourcesRef, `${section}${phoneHead ? '|' : ''}`);
  useFadeEdges(sourcesRef, [sections.length, phoneHead]);
  // Телефон: разделов четыре, а место есть на три — открытый раздел целиком на виду, вне затухания края. Он и так виден — ряд стоит на месте
  useEffect(() => {
    const bar = sourcesRef.current;
    const tab = phoneHead && bar?.querySelector('[aria-selected="true"]');
    if (!tab) return;
    const [from, to] = [tab.offsetLeft - TAB_FADE, tab.offsetLeft + tab.offsetWidth + TAB_FADE];
    const left = from < bar.scrollLeft ? from : to > bar.scrollLeft + bar.clientWidth ? to - bar.clientWidth : bar.scrollLeft;
    if (left !== bar.scrollLeft) bar.scrollTo({ left, behavior: reducedMotion() ? 'auto' : 'smooth' });
  }, [section, sections.length, phoneHead]);
  // Телефон: строка под рукой и посреди списка — новый раздел, отбор и запрос показываем с начала. Чипы «Картинок» — не в строке, а в самом
  // списке: от их нажатия ряд уезжал бы из-под пальца
  const listAt = `${inScenes ? whoAt : section}|${who}|${q}|${tagSel}|${tagNot}`;
  const listWas = useRef(listAt);
  useLayoutEffect(() => {
    if (listWas.current === listAt) return;
    listWas.current = listAt;
    if (phoneHead) rootRef.current?.scrollTo({ top: 0 });
  }, [listAt, phoneHead]);
  useFadeOnChange(gridRef, `${section}/${current}`);
  // «Назвать сцены — около $X»: кнопка владельца, цена на ней (как у перевода); пока идёт — «Называю сцены: 34 из 120». Без ключа
  // нейросети (engine null) и когда всё названо — ничего. Не вышло — строка почему (нет ключа, кончились деньги, служба занята)
  const T = t.scene_titles;
  const [titleBusy, setTitleBusy] = useState(false);
  const [titleErr, setTitleErr] = useState({ id: '', why: '' });
  const est = titles.est;
  const nameScenes = async () => {
    const ok = await confirmDialog({ title: T.ask_title, name: game.displayTitle || game.title, text: T.ask_text(est.todo, est.sec), confirmLabel: T.ask_go, confirmNote: T.price(est.usd) });
    if (!ok) return;
    setTitleBusy(true);
    const r = await titles.start();
    setTitleBusy(false);
    if (!r?.error) markTool('titles');
    setTitleErr({ id: game.id, why: r?.error || '' });
  };
  const titleWhy = (titleErr.id === game.id && titleErr.why) || titles.error;
  const canName = !!est?.engine && est.todo > 0 && !!est.usd;
  // Сказать и предложить нечего — null: от пустого места в ряду оставался бы зазор, а без имён и поиска — целый пустой ряд
  const titleTool = inScenes && current === 'scenes' && owner && (titles.running || canName || titleWhy) ? (
    titles.running ? <span className="titles-progress" role="status">{T.running(titles.done, titles.total)}</span>
      : (
        <>
          {canName && <button type="button" className="gallery-play titles-go" disabled={titleBusy} aria-busy={titleBusy || undefined} data-done={toolDone === 'titles' ? '' : undefined} onClick={nameScenes}
            {...tipOf(T.ask_go, t.feel.tip.g_titles, { paid: t.feel.paid(t.feel.usd(est.usd)) })}><DoneMark done={toolDone === 'titles'} word>{T.go(est.usd)}</DoneMark></button>}
          {titleWhy && <span className="titles-error" role="status">{T.why[titleWhy] || T.why.busy}</span>}
        </>
      )
  ) : null;
  const [findOn, setFindOn] = useState(false);   // фокус в поле поиска (компьютер и планшет)
  const searchRow = inScenes && ready && (sceneTabs[current].length >= SEARCH_FROM || !!titles.rows && Object.keys(titles.rows).length > 0) ? (
    <div className="gallery-scene-search" onFocus={() => setFindOn(true)} onBlur={() => setFindOn(false)}>
      <SearchBox value={find} onChange={(v) => { setFindOf({ at: whoAt, q: v }); setShown(PAGE); }} placeholder={T.search} clearLabel={t.search_clear} maxLength={60} />
    </div>
  ) : null;
  // Лист «Фильтры» телефона (headList). Окно стало широким или раздел другой — он закрыт и сам не откроется
  const [sheet, setSheet] = useState(false);
  const sheetBtn = useRef(null);
  if (sheet && !sheetHead) setSheet(false);
  // Телефон: лупа ставит поле на место разделов; ищем, пока открыта та же вкладка (findAt — она). «Отмена», Escape и «назад» возвращают
  // разделы и стирают запрос: без поля на экране не понять, почему сцен мало
  // Вкладку меняют и в листе, открытом поверх поиска: поиск уходит вместе с листом. Раньше него нельзя: своя запись «назад» у листа выше, и
  // браузер снял бы обе — следующее «назад» закрыло бы лист вместе с галереей
  const findRef = useRef(null);
  const [findAt, setFindAt] = useState('');
  if (findAt && findAt !== whoAt && !sheet) setFindAt('');
  const finding = sheetHead && !!findAt && (!!searchRow || sheet);
  // Поле — сразу в этом же нажатии, потом focus(): iPhone открывает клавиатуру только так (как в Header.jsx)
  const startFind = () => { flushSync(() => setFindAt(whoAt)); findRef.current?.focus({ preventScroll: true }); };
  const stopFind = () => { setFindAt(''); setFindOf({ at: '', q: '' }); };
  useLayer(rootRef, stopFind, { active: finding, focus: '.gallery-row input', modal: false });
  const offerRow = offerShown && (
    <div className="gallery-found gallery-offer">
      <span>{t.scene_list.offer}</span>
      <button type="button" className="tag-reset" onClick={() => setLockedByHand(true)}>{t.scene_list.offer_go}</button>
    </div>
  );
  // Кнопки раздела — справа от чипов, на одном месте; на телефоне — значками (подпись остаётся для чтения с экрана). Подсказки при
  // наведении у них нет: на компьютере подпись видна. Кроме «Вперемешку»: на телефоне это значок-переключатель, результата не видно,
  // и строка HelpLine говорит, что он включился, — словами из тех же атрибутов
  const tools = inScenes && rows.length > 0 ? (
    <>
      <button type="button" className="gallery-play" onClick={playAll} aria-label={t.scene_list.all}><IconPlay /><span className="tool-label">{t.scene_list.all}</span></button>
      <button type="button" className="gallery-play" onClick={playRandom} aria-label={t.scene_list.random}><IconShuffle /><span className="tool-label">{t.scene_list.random}</span></button>
    </>
  ) : albums.length > 0 ? (
    <>
      <button type="button" className="gallery-play" onClick={() => { const i = albums.findIndex((a) => !albumClosed(a)); if (i >= 0) { open(i); setShow(true); } }} aria-label={t.favs_show}><IconPlay /><span className="tool-label">{t.favs_show}</span></button>
      <button type="button" className="gallery-play" aria-pressed={!!order} data-done={toolDone === 'shuffle' ? '' : undefined} onClick={toggleShuffle} aria-label={t.favs_shuffle} {...tipOf(t.favs_shuffle, t.feel.tip.g_shuffle)}><DoneMark done={toolDone === 'shuffle'}><IconShuffle /></DoneMark><span className="tool-label">{t.favs_shuffle}</span></button>
    </>
  ) : null;
  // Наборы кадров вкладки для тегов: в CG — по кадру (кадр анимации — вся анимация одним набором, как в сетке), вся сцена в «Сценах»,
  // на других вкладках — альбом
  const tagItems = useMemo(() => {
    if (!tagIndex || inSounds || !ready) return [];
    if (inScenes) return castRows.map(rowFiles);
    if (current !== 'cg') return tabAlbums(data.albums, current).map((a) => a.files);
    const list = tabAlbums(data.albums, current);
    return [...[...new Set(list.flatMap((a) => (a.anim ? [] : a.files)))].map((f) => [f]), ...list.filter((a) => a.anim).map((a) => a.files)];
  }, [tagIndex, inSounds, ready, inScenes, castRows, data, current]);
  const tagsHere = useMemo(() => tagItems.some((files) => files.some((f) => tagIndex.of.has(f))), [tagItems, tagIndex]);
  const tagResult = inScenes ? t.lines_scenes : current === 'cg' ? t.gallery_frames : t.gallery_tags_albums;
  const tagChanged = (yes, no) => { setTagSel(yes); setTagNot(no); setView(null); setPlaying(false); setShown(PAGE); };
  const pickTag = (tag) => tagChanged(tagSel.includes(tag) ? tagSel.filter((x) => x !== tag) : [...tagSel, tag], tagNot.filter((x) => x !== tag));
  const notTag = (tag) => tagChanged(tagSel.filter((x) => x !== tag), tagNot.includes(tag) ? tagNot.filter((x) => x !== tag) : [...tagNot, tag]);
  const resetTags = () => tagChanged([], []);
  const tagN = tagSel.length + tagNot.length;
  // Игру ещё не разобрали — кнопка всё равно есть: панель скажет почему, иначе фильтр выглядит пропавшим. Если разобрали,
  // а на этой вкладке тегов нет (диалоги) — кнопки нет
  const tagTool = (tagsHere || tagN > 0 || tagIndex?.has.size === 0) && !inSounds ? (
    <button ref={tagBtn} type="button" className="gallery-play tag-tool" aria-haspopup="dialog" aria-expanded={tagPanel} aria-pressed={tagN > 0} onClick={() => setTagPanel((on) => !on)} aria-label={t.gallery_tags}>
      <IconTag /><span className="tool-label">{t.gallery_tags}</span>{tagN > 0 && <span className="tag-tool-n">{tagN}</span>}
    </button>
  ) : null;
  // Кнопка ушла (вкладка без тегов) — панель закрыта и сама не откроется, когда вернёмся
  if (tagPanel && !tagTool) setTagPanel(false);
  // «Внешность» (LookPick): только у игры, где настройка нашлась (data.looks). Новое оглавление отличается обложками сцен, места плиток те же;
  // галерею тем временем пересобрали, а кадр уже открыт — не трогаем: он держится за номер альбома
  const [lookPanel, setLookPanel] = useState(false);
  const lookBtn = useRef(null);
  const look = useLookPick(game.id, (looks) => setData((d) => d && { ...d, looks }), (d) => {
    rememberGame(game.id, d);
    setData((was) => (viewOpen.current && was?.builtAt !== d.builtAt ? was : d));
  });
  const lookTool = inScenes && ready && data.looks?.length > 0 ? (
    <button ref={lookBtn} type="button" className="gallery-play look-tool" aria-haspopup="dialog" aria-expanded={lookPanel} onClick={() => setLookPanel((on) => !on)} aria-label={t.look.title}>
      <IconHanger /><span className="tool-label">{t.look.title}</span>
    </button>
  ) : null;
  if (lookPanel && !lookTool) setLookPanel(false);
  // Образцы — кадры одной из сцен. Ни одной открытой сцены с таким кадром нет («Без спойлеров») или на нём тег из «Не показывать» — размыты.
  // Самих образцов в альбомах может не быть, поэтому судим и по кадру альбома, с которого они сняты (like)
  const lookShut = (s) => {
    const files = [s.like, ...s.options.map((o) => o.file)].filter(Boolean);
    if (revealed.has(`look\n${s.id}`)) return false;
    if (hiddenIn(files)) return hid.mode === 'blur' || !hiddenShown;
    const met = (r) => foundSet.has(rowEvent(r)) || revealed.has(`${r.album.key}\n${r.n}`);
    return locked && !!foundSet && sceneTabs.scenes.some(rowEvent) && !sceneTabs.scenes.some((r) => met(r) && rowFiles(r).some((f) => files.includes(f)));
  };
  // Окно уже закрыли, а выбор не сохранился — скажет тост
  useEffect(() => {
    if (look.err && !lookPanel) window.dispatchEvent(new CustomEvent('rpg-toast', { detail: { message: lookErrText(t, look.err), type: 'error', action: { label: t.retry, onClick: look.again } } }));
  }, [look.err]); // eslint-disable-line react-hooks/exhaustive-deps
  // Числа — только когда их показывают: панель открыта или теги выбраны
  const tagNums = useMemo(() => (tagIndex && (tagPanel || tagN) ? tagCounts(tagItems, tagSel, tagNot, tagIndex) : null), [tagItems, tagSel, tagNot, tagIndex, tagPanel, tagN]);
  // Подсказка — одна строка: что делает нажатие и где то же самое в другом виде; вторая половина — только на компьютере
  const h = t.gallery_hint;
  const sh = t.scene_list.hint;
  const legend = [['v', IconSound, t.scene_list.voice], ['b', IconFork, t.scene_list.choice], ['m', IconFilm, t.scene_list.video], ['a', IconLoop, t.scene_list.anim]]
    .filter(([k]) => rows.some((r) => r.sum?.[k] || (k === 'a' && r.anim)));
  const hintBody = !ready || inSounds ? null : inScenes ? (
    <p className="gallery-hint" id={help.id}>
      {sh[current]}
      <span className="hint-more"> {sh[`${current}_more`]}{castRow && ` ${t.scene_list.cast_hint}`}
        {current === 'scenes' && legend.map(([k, Ic, label]) => <span key={k}> <span className="hint-ic"><Ic /> {label}</span></span>)}
      </span>
    </p>
  ) : (
    <p className="gallery-hint" id={help.id}>
      {h.pics}
      {albums.some((a) => a.script) && <> <span className="hint-ic"><IconTalk /></span> {h.mark}</>}
      <span className="hint-more"> {albums.some((a) => a.script) && `${h.pics_more} `}{h.keys}</span>
    </p>
  );

  // Нижняя панель просмотра: слева — чем смотреть (сцена, пауза анимации, показ и его секунды), справа на
  // постоянных местах — «Заполнить» или звук, сердце, на компьютере «На весь экран», «Ещё» крайней. Редкое — строками «Ещё» (ViewerMore),
  // клавиши те же. На телефоне в панели не больше пяти кнопок: что не влезло слева, уходит в «Ещё» (fitBar). Заглушек, которые держали
  // место, больше нет: правая группа прижата к краю и не сдвигается, когда «Заполнить» пропадает
  const where = !file ? '' : album.loose || album.live2d || /^(scenes|events)\//.test(album.key) ? (album.loose ? t.gallery_loose : album.live2d?.name || sceneName(album.key)) : '';
  const animPlay = canPlay && !!album.anim;
  // Пока идёт показ, первыми остаются он и его секунды: «Сцена» и «Пауза» на телефоне тогда уходят в «Ещё»
  const barLeft = !file ? [] : [
    album.script && { key: 'scene', rank: show ? 2 : 0, w: wordW(t.scene.watch_short) },
    animPlay && { key: 'play', rank: show ? 3 : 1, w: wordW(t.gallery_play.length > t.gallery_pause.length ? t.gallery_play : t.gallery_pause) },
    { key: 'show', rank: show ? 0 : 2, w: wordW(t.favs_show) },
    show && { key: 'step', rank: 1, w: ICON_W },
  ].filter(Boolean);
  // Место справа: звук сцены в кино, звук петли или «Заполнить» — одно на кадр
  const slot = !file ? '' : filmActive ? 'film' : withSound ? 'sound' : fill.show ? 'fill' : '';
  const heart = !!file && !isRig(album);
  const full = !phone && document.fullscreenEnabled;
  const barMenu = !file ? [] : [
    canPlay && !album.anim && { key: 'frames', group: 0, icon: playing ? IconPause : IconLoop, label: playing ? t.gallery_frames_stop : t.gallery_frames_play, hint: t.key_space_name },
    show && filmable && { key: 'film', group: 0, icon: IconFilm, label: t.film.label, checked: filmOn, keep: true },
    !show && canDrift && { key: 'drift', group: 0, icon: IconDrift, label: t.drift.go },
    (!!album.anim || playing || loop || isRig(album)) && { key: 'speed', group: 0, icon: IconClock, label: t.gallery_speed_label, value: t.gallery_speed_value(speed), keep: true },
    !!album.live2d && { key: 'l2d-loop', group: 0, icon: IconLoop, label: t.gallery_l2d_loop, checked: l2dLoop, keep: true },
    slot === 'film' && fill.show && { key: 'fill', group: 0, icon: IconFillHeight, label: t.scene.fill, checked: zoom.zoomed },
    phone && document.fullscreenEnabled && { key: 'full', group: 0, icon: IconExpand, label: t.favs_fullscreen, hint: 'F' },
    tagged && { key: 'similar', group: 1, icon: IconSimilar, label: t.pics_similar },
    tagged && { key: 'tags', group: 1, icon: IconTag, label: t.gallery_tags_frame, checked: tagsOn, keep: true },
    // Другу — только кадры самой игры: не картинки сайтов, не ролики и анимации, не наборы Spine и Live2D. Адрес уходит ссылкой
    !!onSendFrame && !album.anim && !isRig(album) && !isVideo(file) && { key: 'send', group: 2, icon: IconSend, label: t.friendmail.send_frame, attrs: { 'data-fm': 'send-frame' } },
    brokenMark.can && album.kind === 'cg' && !album.anim && !isVideo(file) && { key: 'broken', group: 2, icon: IconBan, label: t.broken_frame, disabled: brokenMark.busy },
  ].filter(Boolean);
  const fit = fitBar(barLeft, (slot ? 1 : 0) + (heart ? 1 : 0), barMenu.length, phone);
  // Не влезло на телефоне — первыми строками меню, в том же порядке
  const barAway = !file ? [] : [
    album.script && !fit.keep.has('scene') && { key: 'scene', group: 0, icon: IconScene, label: t.scene.watch, hint: 'Enter' },
    animPlay && !fit.keep.has('play') && { key: 'play', group: 0, icon: playing ? IconPause : IconLoop, label: playing ? t.gallery_pause : t.gallery_play, hint: t.key_space_name },
    !fit.keep.has('show') && { key: 'show', group: 0, icon: show ? IconPause : IconSlides, label: t.favs_show },
  ].filter(Boolean);
  const favLabel = !file ? '' : favs.has(favFile) ? t.favs_remove : clipCount(baseAlbums[view.album]) ? t.favs_add_clip : album.anim ? t.favs_add_anim : t.favs_add;
  const barItems = [...barAway, ...barMenu].sort((a, b) => a.group - b.group);
  // Выбор сцены открывается от кнопки «Сцена», а когда она ушла в меню, — от «Ещё»
  const pickAnchor = fit.keep.has('scene') ? watchRef : moreBtn;
  // Строка «Ещё» нажата: те же действия, что у прежних кнопок панели и у клавиш
  const barAct = (key) => {
    if (key === 'scene') watch(album);
    else if (key === 'play' || key === 'frames') togglePlay();
    else if (key === 'show') setShow((on) => !on);
    else if (key === 'film') setFilmOn(!filmOn);
    else if (key === 'drift') startDrift();
    else if (key === 'speed') nextSpeed();
    else if (key === 'l2d-loop') setL2dLoop((on) => !on);
    else if (key === 'fill') fill.toggle();
    else if (key === 'full') fullscreen();
    else if (key === 'similar') similarPictures(game.id, album.anim ? album.files[0] : file);
    else if (key === 'tags') { writeTagsOn(!tagsOn); setTagsOn(!tagsOn); }
    else if (key === 'send') onSendFrame(file);
    else if (key === 'broken') brokenMark.mark(game.id, file, () => { setBroken((b) => new Set(b).add(file)); advance(); });
  };

  // Над игрой: игра стоит на паузе — тусклой строкой, на какой реплике (не кнопка: без рамки и черты)
  const pausedLine = overGame ? (
    <p className="gallery-paused"><IconPause />{t.gallery_paused(paused?.name || '', paused?.line || '')}</p>
  ) : null;

  const toTop = () => rootRef.current?.scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' });
  const sourcesRow = (
    <div className="gallery-sources" role="tablist" aria-label={t.gallery_title} ref={sourcesRef}>
      {sections.map((x) => (
        <button key={x.key} type="button" role="tab" aria-selected={section === x.key} className={`gallery-source${section === x.key ? ' active' : ''}`}
          onClick={() => {
            // Телефон, прокрутили вниз: открытый раздел возвращает наверх, а не сбрасывает чип (на компьютере это делает узкая строка .gallery-mini)
            if (phoneHead && scrolled && section === x.key) { toTop(); return; }
            setSecPick(x.key); setTab(null); setView(null); setPlaying(false); setShown(PAGE);
          }}>
          {t.gallery_sections[x.key]}{x.n ? <span className="gallery-source-count"> {x.n}</span> : null}
        </button>
      ))}
      <span className="tabs-ink" aria-hidden="true" />
    </div>
  );
  // Телефон: строка шапки. Число у «Фильтров» — сколько человек отобрал сам: диалоги, имя, теги
  const name = game.displayTitle || game.title;
  const pickedN = (current !== chips[0] ? 1 : 0) + (whoChips?.length || only ? 1 : 0) + tagN;
  const headRow = (
    <div className={`gallery-row${finding ? ' finding' : ''}`}>
      <h2 className="sr-only">{t.gallery_title}, {name}</h2>
      {sourcesRow}
      {finding && <SearchBox value={find} onChange={(v) => { setFindOf({ at: whoAt, q: v }); setShown(PAGE); }} placeholder={T.search_short} clearLabel={t.search_clear} maxLength={60} inputRef={findRef} onEnter={() => {}} />}
      {sheetHead && searchRow && !finding && <button type="button" className="row-ic" onClick={startFind} aria-label={T.search}><IconSearch /></button>}
      {sheetHead && (
        <button ref={sheetBtn} type="button" className={`row-ic row-filters${pickedN ? ' set' : ''}`} aria-haspopup="dialog" aria-expanded={sheet} aria-label={pickedN ? `${t.filters}: ${pickedN}` : t.filters} onClick={() => setSheet(true)}>
          <IconSliders />{pickedN > 0 && <span className="tag-tool-n">{pickedN}</span>}
        </button>
      )}
      {finding ? <button type="button" className="row-cancel" onClick={stopFind}>{t.cancel}</button>
        : <button type="button" className="gallery-close" onClick={onClose} aria-label={t.close}><IconClose /></button>}
    </div>
  );
  // Лист «Фильтры»: всё, что было в шапке «Сцен». Отбор действует сразу, «Показать N» его закрывает. Кнопки, которые уводят из списка
  // («Смотреть подряд», «Случайная», «Теги», «Внешность»), лист закрывают сами; «Назвать сцены» — нет: ход и отказ видны здесь же
  const helpMark = hintBody && <HelpMark help={help} t={t} />;
  // Компьютер и планшет: над плитками «Сцен» два ряда, а не четыре. Сверху вкладки, «Без спойлеров» со счётом и
  // кнопки, ниже — кто в сцене слева и поиск справа. Имён в игре нет — их место занимает «Без спойлеров»; слева сверху пусто — туда встаёт
  // поиск. Пока имена не пришли, считаем, что они есть: иначе переключатель и поле прыгали бы из ряда в ряд у каждой игры
  const castHere = !!castRow || (inScenes && hasScenes && cast?.id !== game.id);
  const foundRow = foundShown && (
    <div className="gallery-found">
      <label className="set-toggle">
        <span className="set-label">{t.scene_list.nospoil}</span>
        {/* Переключатель — этой игры: выключили — защита снята только с неё, остальные игры закрыты как были */}
        <input type="checkbox" role="switch" checked={sw.checked} onChange={(e) => setGameSpoil(game.id, e.target.checked, { noSpoil, started })} />
      </label>
      <span>{t.scene_list.found_short(foundN, sceneTabs.scenes.length)}</span>
    </div>
  );
  // Имена и счёт приходят позже плиток. Поле, в котором уже печатают, из ряда в ряд не уходит: потерялись бы буквы и фокус
  const topFree = !chipRow && !(castHere && foundRow);
  const [searchTop, setSearchTop] = useState(topFree);
  if (searchTop !== topFree && !findOn && !find) setSearchTop(topFree);
  // Без имён «Без спойлеров» уходит вниз, только чтобы пустить наверх поиск; поиска нет (сцен мало) — второй ряд ни к чему
  const foundTop = castHere || !searchRow;
  const headTools = tools || tagTool || lookTool || helpMark;
  const headList = sheet && (
    <FiltersSheet t={t} over name={name} count={rows.length} applyLabel={current === 'dialogue' ? '' : t.gallery_tags_apply(t.lines_scenes(rows.length))}
      onApply={() => setSheet(false)} onClose={() => setSheet(false)} onReset={() => { setTab(null); pickWho(null); if (tagN) resetTags(); }}>
      <div className="head-list">
        {chipRow && (
          <fieldset className="find-fgroup">
            <legend>{t.scenes_lib.show_what}{helpMark}</legend>
            <div className="find-fchips" role="tablist">{chipRow}</div>
          </fieldset>
        )}
        {help.open && hintBody}
        {castRow && <fieldset className="find-fgroup"><legend>{t.scene_list.cast}{pageLink}</legend>{castRow}</fieldset>}
        {foundShown && (
          <label className="catalog-check find-fmine">
            <span>{t.scene_list.nospoil}<span className="find-fsub">{t.scene_list.found(foundN, sceneTabs.scenes.length)}</span></span>
            <input type="checkbox" role="switch" checked={sw.checked} onChange={(e) => setGameSpoil(game.id, e.target.checked, { noSpoil, started })} />
          </label>
        )}
        {offerRow}
        <div className="gallery-tools" onClick={(e) => { if (e.target.closest('.gallery-play:not(.titles-go)')) setSheet(false); }}>{tools}{tagTool}{lookTool}{titleTool}{!chipRow && helpMark}</div>
      </div>
    </FiltersSheet>
  );

  return createPortal(
    // Окно нарисовано в body, но события React идут по дереву компонентов — до фона окна игры, а
    // нажатие по фону его закрывает. Поэтому дальше галереи нажатия не пускаем
    <div ref={rootRef} className={`gallery${overGame ? ' over-game' : ''}${pending ? ' gallery-pending' : ''}${direct && initialFile && (file || scene || pending) ? ' gallery-direct' : ''}${hidden ? ' covers-hidden' : ''}${phoneHead ? ' one-row' : ''}`} role="dialog" aria-modal="true" aria-label={t.gallery_title} tabIndex={-1} onClick={(e) => e.stopPropagation()} onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 150)}
      // Нашли и листаем — клавиатура телефона уходит и не закрывает половину сцен; запрос остаётся
      onTouchMove={finding ? (e) => { if (!e.target.closest('.gallery-row')) findRef.current?.blur(); } : undefined}>
      {!phoneHead && <div className={`gallery-mini${scrolled ? ' on' : ''}`}>
        <button type="button" className="gallery-mini-here" tabIndex={scrolled ? 0 : -1} aria-label={t.gallery_to_top} onClick={toTop}>
          <span className="gallery-mini-game">{game.displayTitle || game.title}</span>
          <span className="gallery-mini-where">{t.gallery_sections[section]}{(section === 'pics' || section === 'scenes') && chips.length > 1 && <span className="gallery-mini-chip">{t.gallery_tabs[current]}</span>}</span>
        </button>
        <button type="button" className="gallery-mini-close" tabIndex={scrolled ? 0 : -1} onClick={onClose} aria-label={t.close} data-tip={t.close}><IconClose /></button>
      </div>}
      {pending && (
        <div ref={ghostRef} className="gallery-view gallery-ghost" role="dialog" aria-modal="true" aria-label={t.gallery_viewer} onClick={close}>
          <img src={ghostThumb} alt="" />
          <button type="button" className="lightbox-close gallery-view-close" onClick={(e) => { e.stopPropagation(); close(); }} aria-label={t.gallery_back}><IconClose /></button>
        </div>
      )}
      {phoneHead && headRow}
      {/* У «Сцен» на телефоне под строкой ничего нет (всё в листе), кроме «Игра на паузе» над игрой */}
      {(!sheetHead || pausedLine) && <div className="gallery-head">
        {phoneHead ? pausedLine || <p className="gallery-game">{name}</p> : (
          <>
            <h2 className="stats-title">{t.gallery_title}<span className="gallery-game">{name}</span></h2>
            {pausedLine}
            <button type="button" className="gallery-close" onClick={onClose} aria-label={t.close} data-tip={t.close}><IconClose /></button>
            {sourcesRow}
          </>
        )}
        {!sheetHead && (chipRow || headTools || castHere || foundRow || offerRow || titleTool || searchRow) && (
          <div className="gallery-lv2">
            {chipRow && <div ref={chipsRef} className="gallery-tabs" role="tablist">{chipRow}</div>}
            {searchTop && searchRow}
            {foundTop && foundRow}
            {headTools && <div className="gallery-tools">{tools}{tagTool}{lookTool}{helpMark}</div>}
            {(castRow || (!foundTop && foundRow) || titleTool || (!searchTop && searchRow)) && (
              <div className="gallery-cast-line">
                {castRow}{!foundTop && foundRow}{pageLink}
                {titleTool && <div className="gallery-tools">{titleTool}</div>}
                {!searchTop && searchRow}
              </div>
            )}
            {offerRow}
          </div>
        )}
        {/* Телефон: кнопки раздела там значками — строка под ними говорит, что включилось, и даёт выключить */}
        {(tools || tagTool) && <HelpLine scope=".gallery-lv2" t={t.feel} className="gallery-help" />}
        {!sheetHead && help.open && hintBody}
      </div>}
      {/* Над игрой — в рамке игры: рамка бывает на весь экран, и лист в body был бы под ней */}
      {headList && createPortal(headList, container || document.body)}
      {tagN > 0 && !inSounds && ready && tagNums && (
        <TagPicked t={t} picked={tagSel} not={tagNot} count={tagResult(tagNums.total)} hidden={tagHidden || tagIndex.hidden} onPick={pickTag} onNot={notTag} onReset={resetTags} onHidden={setTagHidden} />
      )}

      {(hiddenHere > 0 || (hiddenShown && hid.mode === 'hide' && hid.tags.length > 0)) && !inSounds && ready && (
        <p className="hid-count hid-count-line gallery-hid">
          {hiddenHere > 0 && <span data-tip={t.hidden_n_hint}>{t.hidden_n(hiddenHere)}</span>}
          <button type="button" className="tag-reset" onClick={() => setHiddenShown((v) => !v)}>{hiddenShown ? t.hidden_here_hide : t.hidden_here_show}</button>
        </p>
      )}

      {error && <StateView kind="error" title={error} onRetry={() => { retryOnce.current = true; setError(''); setReload((n) => n + 1); }} retryLabel={t.retry} />}
      {!error && data?.state === 'building' && (
        // Мимик 64 по центру; когда счёт известен, клетки горят снизу по доле «N из M» (глаза моргают в том же ритме)
        <div className="gallery-wait">
          <MimicLoader size={64} col frac={data.total ? data.done / data.total : undefined}>
            <p className="gallery-note">{t.gallery_building(data.done, data.total)}</p>
          </MimicLoader>
        </div>
      )}
      {ready && !inSounds && data.ownScenes && <p className="gallery-note">{t.gallery_own_scenes}</p>}
      {ready && !inSounds && !inScenes && albums.length === 0 && !tagN && <StateView title={t.gallery_empty} />}
      {ready && !inSounds && tagN > 0 && (inScenes ? rows : albums).length === 0 && <StateView title={t.gallery_tags_nothing} hint={t.gallery_tags_nothing_hint} />}
      {ready && inScenes && q && !tagN && rows.length === 0 && <StateView title={T.nothing} />}


      {inScenes && ready && <SceneList rows={rows.slice(0, shown)} t={t} src={src} spineCover={spineCover} foundOf={foundOf} veiledOf={veiledRow} onOpen={(i) => { const r = rows[i]; if (r && veiledRow(r)) setRevealed((v) => new Set(v).add(`${r.album.key}\n${r.n}`)); else playRow(i, false); }} game={game} unlockOf={unlockOf} lock={locked} met={persons ? (pid) => !!persons.get(pid)?.met : null} />}
      {tagPanel && tagTool && tagNums && (
        <TagPanel t={t} anchor={sheetHead ? sheetBtn : tagBtn} counts={tagNums.counts} total={tagNums.total} picked={tagSel} not={tagNot} onPick={pickTag} onNot={notTag} onReset={resetTags} result={tagResult} none={t.gallery_tags_none} onClose={() => setTagPanel(false)} />
      )}
      {lookPanel && lookTool && (
        <LookPick t={t} sets={lookSets(t, data.looks, look.want)} busy={look.busy} err={look.err} ar={data.screen?.w && data.screen.h ? `${data.screen.w} / ${data.screen.h}` : undefined} src={(f) => src('thumb', f)}
          anchor={sheetHead ? sheetBtn : lookBtn} shut={lookShut} onShow={(s) => setRevealed((v) => new Set(v).add(`look\n${s.id}`))} onPick={look.choose} onAgain={look.again} onClose={() => setLookPanel(false)} />
      )}
      {resumeAt >= 0 && !tagN && (
        <p className="hid-count hid-count-line gallery-resume" style={view ? { visibility: 'hidden' } : undefined} inert={view ? true : undefined}>
          <button type="button" className="tag-reset" onClick={resume}>{t.gallery_resume(resumeAt + 1, albums.length)}</button>
        </p>
      )}
      {ready && !inSounds && !inScenes && (
        // CG — в форме экрана игры, кадр целиком; размер плитки известен до загрузки картинки, сетка не прыгает (gallery.css)
        <div ref={gridRef} className="gallery-grid" data-tab={current} style={current === 'cg' && data?.screen?.w && data.screen.h ? { '--tile-ar': `${data.screen.w} / ${data.screen.h}` } : undefined}>
          {wall.slice(0, shown).flatMap(({ a, i, k, n, v, id, stack, stackId, pile }, j) => {
            // Плитка круга: обложка — первый кадр круга, сердечко — если в избранном что-то из его кадров. У анимации, что начинается
            // сырой основой под склейками-окнами, — первая склейка (animCover): иначе плитка — полоска на чёрном
            const pic = v ? animCover(v.files) : a.anim ? animCover(a.files, a.cover || a.files[0]) : a.cover || a.files[0];
            const own = v ? v.files : stack ? stack.flatMap((x) => x.a.files) : a.files;
            // Плитка стопки остаётся той же кнопкой и той же картинкой, когда стопку раскрыли (key — её альбома)
            // С клавиатуры (detail 0) фокус встаёт на первую; от мыши и пальца рамки фокуса на картинке не остаётся
            const flip = (e) => { if (e.detail) e.currentTarget.blur(); flipStack(stackId, stack, !e.detail); };
            // «Персонажи»: перед первым врагом — заголовок группы (extra — свои враги и крупные лица, они в конце). Список плоский
            // (flatMap): плитку в своём списке React привязал бы к месту, и отбор по тегам грузил бы все картинки заново
            return [j === extraAt && <h3 key="extra" className="gallery-part">{t.gallery_extra}</h3>, (
            <div key={id} className={`tile-cell${stack ? ' near-stack' : pile ? ' near-open' : ''}`}>
            <button type="button" data-akey={a.key} data-clip={v ? k : undefined} data-stack={stackId} aria-expanded={stack ? false : undefined} className={`gallery-tile ${a.kind}`} aria-label={v ? `${tileName(a) || t.gallery_tabs.animation} ${i + 1}, ${t.gallery_clip_of(k + 1, n)}` : stack ? `${tileLabel(a, i)}, ${t.near_count(stack.length)}` : tileLabel(a, i)} onClick={stack ? flip : () => open(i, k)} {...(isRig(a) ? null : veilOf(hid, hiddenIn([veilKey(a, k)[0]]), veilKey(a, k)[1], t))}>
              {/* Миниатюру сервер делает по запросу и может не успеть сразу — ещё попытки (RetryImg) */}
              {/* У набора Spine и модели Live2D — кадр с первого просмотра (galleryView.js), пока его нет — пустая плитка с названием */}
              {isRig(a) ? (spineCover(a) ? <img src={spineCover(a)} alt="" className="loaded" /> : <span className="gallery-tile-empty rig" aria-hidden="true"><BrandMark size={48} /></span>)
                : devHere && !isVideo(a.cover || a.files[0])
                  // Режим «это устройство»: готовая миниатюра сервера, а её нет — плитку собирает браузер (DeviceThumb)
                  ? <DeviceThumb game={game.id} file={pic} v={String(data?.wv || data?.builtAt || '')} alt="" loading={j < FIRST ? undefined : 'lazy'} fallback={<span className="gallery-tile-empty" aria-hidden="true" />} />
                  : <RetryImg src={src('thumb', pic)} alt="" loading={j < FIRST ? undefined : 'lazy'} fallback={<span className="gallery-tile-empty" aria-hidden="true" />} />}
              {/* Имя сцены — если оно человеческое («Finn x Alice Picnic», папка сцены), а не «ada_c118» */}
              {/* Альбом события и сцена — с названием из игры (реплика, имя события); у альбома по имени файла — только человеческое */}
              {/* «Отдельные картинки» — картинки, которым не нашлось сцены: одним альбомом в конце */}
              {own.some((f) => favs.has(f)) && <span className="gallery-fav-badge" aria-label={t.favs_in}><IconHeart /></span>}
              {/* Значки внизу слева: ролик (плёнка), анимация, облачко — у альбома есть сцена с репликами */}
              {(a.kind === 'video' || a.kind === 'animation' || a.anim || a.script) && (
                <span className="tile-badges">
                  {(a.kind === 'video' || a.kind === 'animation' || a.anim) && <span className={`gallery-badge ${a.anim ? 'animation' : a.kind}`} aria-label={t.gallery_tabs[a.anim ? 'animation' : a.kind]} data-tip={t.gallery_tabs[a.anim ? 'animation' : a.kind]}>{a.kind === 'video' ? <IconFilm /> : <IconLoop />}</span>}
                  {a.script && <span className="gallery-badge gallery-scene-mark" aria-label={t.scene_list.has} data-tip={t.scene_list.has}><IconTalk /></span>}
                </span>
              )}
            </button>
            {/* Стопка: из-под плитки видны нижние края двух следующих картинок. Закрытую («Не показывать») и край не показывает */}
            {stack && (
              <span className="near-edges" aria-hidden="true">
                {stack.filter((x) => x.a !== a).slice(0, 2).map((x) => {
                  const f = x.a.cover || x.a.files[0];
                  return <span key={x.id} className="near-edge">{!albumClosed(x.a, x.k) && (devHere ? <DeviceThumb game={game.id} file={f} v={String(data?.wv || data?.builtAt || '')} alt="" loading="lazy" /> : <RetryImg src={src('thumb', f)} alt="" loading="lazy" />)}</span>;
                })}
              </span>
            )}
            {/* Название и число кадров — под плиткой, а не на картинке (TileCap). У стопки — сколько в ней; «Свернуть» — под первой и последней */}
            {stack ? <span className="tile-cap near-cap"><span className="near-n">{t.near_count(stack.length)}</span></span>
              : pile && (pile.at === 0 || pile.at === pile.n - 1) ? (
                <span className="tile-cap near-cap">
                  {pile.at === 0 && <span className="near-n">{t.near_count(pile.n)}</span>}
                  <button type="button" className="near-fold" aria-expanded="true" onClick={() => flipStack(pile.id)}>{t.near_fold}</button>
                </span>
              ) : <TileCap name={tileName(a)} count={v ? t.gallery_clip_of(k + 1, n) : a.files.length > 1 ? countOf(a) : ''} />}
            </div>
            )];
          })}
        </div>
      )}
      {scene && <SceneView key={`${scene.album.key}\n${scene.n}`} game={game} t={t} album={scene.album} n={scene.n} at0={scene.from} fromText={scene.fromText} lang0={scene.lang0} title={scene.title} gist={scene.gist} speed={speed} hidden={hidden} auto0={scene.chain && chainAuto} onAuto={scene.chain ? setChainAuto : null} fresh={!!scene.chain} look={Object.keys(look.want).length ? look.want : null} onNext={nextRow} onClose={() => setScene(null)} />}
      {sounds && <SoundRoom game={game} t={t} sounds={sounds} active={!!inSounds} hidden={hidden} />}
      {(inScenes ? rows : wall).length > shown && <div ref={more} className="gallery-more-sentinel" />}

      {file && (
        <div
          ref={viewRef}
          className={`gallery-view${plain || animSeek ? ' has-vseek' : ''}${filmActive ? ' film' : ''}${ui.off ? ' ui-off' : ''}`}
          role="dialog"
          aria-modal="true"
          aria-label={t.gallery_viewer}
          tabIndex={-1}
          onClick={close}
          {...swipe}
          onTouchStart={(e) => { touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; }}
          onTouchEnd={(e) => {
            // Картинку по горизонтали уже листал свайп за пальцем (useGalleryImage): второй раз не листаем, а нажатие после него отменяем
            if (took()) { e.preventDefault(); return; }
            // Жест на панели (листают полосу тегов) кадры не листает, как и свайп за пальцем.
            // Палец на плеере — это перемотка ролика, а не листание (у петли плеера нет — листаем). Увеличенную картинку
            // палец двигает, а не листает
            if (e.target.closest?.('.vseek, .gallery-bar') || zoom.blocks()) return;
            const from = touch.current || { x: e.changedTouches[0].clientX, y: e.changedTouches[0].clientY };
            const dx = e.changedTouches[0].clientX - from.x;
            const dy = e.changedTouches[0].clientY - from.y;
            // Больше вбок — кадр, больше вверх-вниз — альбом (вверх — следующий, как в ленте)
            if (Math.abs(dy) > 40 && Math.abs(dy) > Math.abs(dx)) { e.preventDefault(); stepAlbum(dy < 0 ? 1 : -1); }
            else if (Math.abs(dx) > 40) { e.preventDefault(); step(dx < 0 ? 1 : -1); }
          }}
        >
          {album.live2d ? (
            // Модель играет на canvas, как скелет Spine ниже: касание листает к следующему движению, плеер сцены холст не делит
            !scene && <Suspense fallback={null}><rigs.live2d key={album.key} game={game} album={album} file={file} speed={speed} hidden={hidden} loop={l2dLoop} exp={expNow} still={spineCover(album)} onFail={(why) => { setRigWhy(why); setModelFailed(album.key); }} onClick={(e) => { e.stopPropagation(); step(1); }} /></Suspense>
          ) : album.spine ? (
            // Скелет играет рантайм игры в рамке (SpineView); касание листает к следующей анимации, как у картинки. Пока открыт плеер
            // сцены, у которого своя рамка, эту убираем: контекстов WebGL в браузере считаные штуки
            !scene && <Suspense fallback={null}><rigs.spine key={album.key} game={game} album={album} file={file} speed={speed} hidden={hidden} still={spineCover(album)} onFail={(why) => { setRigWhy(why); setModelFailed(album.key); }} onClick={(e) => { e.stopPropagation(); step(1); }} /></Suspense>
          ) : isVideo(file) ? (
            // key — новый плеер на каждый ролик: иначе браузер доигрывал бы прежний
            album.kind === 'animation'
              // Ролик-петля — как GIF: по кругу, без кнопок. Звук (если он есть) — только по кнопке в панели; скрытие (H) глушит
              // Со звуком браузер (Safari) может не дать запуститься без касания — тогда без звука, а не стоп-кадр
              // Скорость — и по умолчанию: загрузка ролика сбрасывает playbackRate на defaultPlaybackRate
              // Под H стоит (под размытием его не видно). pause() до загрузки снимает и автозапуск — поэтому после H play() сами,
              // даже если ролик ещё грузится
              ? <video key={file} ref={(v) => { if (v) { v.defaultPlaybackRate = speed; v.playbackRate = speed; if (hidden) v.pause(); else if (v.paused) v.play().catch(() => {}); } }} src={api(game.id, 'video', file)} autoPlay loop muted={!(sound && withSound) || hidden} playsInline onClick={(e) => { e.stopPropagation(); step(1); }}
                onCanPlay={(e) => { const v = e.currentTarget; if (v.paused && !v.muted) v.play().catch(() => { v.muted = true; v.play().catch(() => {}); }); }} />
              // Заставка или сцена со звуком — плеером, один раз
              : <video key={file} ref={attachVideo} src={api(game.id, 'video', file)} autoPlay playsInline onClick={(e) => { e.stopPropagation(); vid.toggle(); }} onEnded={() => { if (show) advance(); }} />
          ) : onCanvas ? (
            // Анимация на холсте плеера устройства: тот же ящик, увеличение и «Заполнить», что у картинки. Пока первый кадр не готов,
            // под холстом — обложка альбома из сетки
            <canvas
              key={album.key} {...zoom.props} className="gallery-canvas" data-pixel={album.pixel ? '1' : undefined}
              style={painted === album.key ? { ...zoom.props.style, ...pixStyle }
                : { ...zoom.props.style, ...pixStyle, backgroundImage: `url("${thumbOf(album.cover || album.files[0])}")`, backgroundPosition: 'center', backgroundSize: 'contain', backgroundRepeat: 'no-repeat' }}
              onClick={pictureClick}
            />
          ) : (
            <img
              key={picTry.n ? `${imgSrc}#${picTry.n}` : imgSrc} src={imgSrc} alt="" {...zoom.props} data-pixel={album.pixel ? '1' : undefined}
              // Пока кадр грузится целиком, под ним уже лежит его миниатюра: у обложки альбома она в кэше (сетка её показала), у кадра,
              // открытого из ленты, поиска или «Кто есть кто», — та, что показывал источник. У анимации — только обложка: её кадры
              // сменяются сами. Снимаем по загрузке: у прозрачной картинки миниатюра иначе просвечивала бы сквозь неё
              style={!playing && (!album.anim || (album.cover || album.files[0]) === file) && imgSrc === wantSrc && fullSrc !== imgSrc
                ? { ...zoom.props.style, ...pixStyle, backgroundImage: `url("${thumbOf(file)}")`, backgroundPosition: 'center', backgroundSize: 'contain', backgroundRepeat: 'no-repeat' }
                : { ...zoom.props.style, ...pixStyle }}
              onLoad={(e) => { setFullSrc(imgSrc); if (imgSrc === ready1) setOnView(stillFile); if (imgSrc !== holder) measure(e.currentTarget, imgSrc); }}
              onError={(e) => {
                // Приготовленная устройством не открылась (браузер не разобрал файл) — этот кадр с сервера
                if (devHere && imgSrc === devStill) { markFailed(game.id, stillFile); setRedo((n) => n + 1); return; }
                picTry.failed(e.currentTarget);
              }}
              onClick={pictureClick}
            />
          )}
          {/* Spine или Live2D не играет: проигрывателя нет ни в игре, ни среди загруженных, или набор не открылся. Есть кадр — строка под
              ним, а не поверх. Владельцу при «нет проигрывателя» — кнопка к своим файлам (Настройки → «Разбор» → «Spine и Live2D») */}
          {modelFailed === album.key && (
            <p className={`gallery-view-note${isRig(album) && spineCover(album) ? ' low' : ''}`} onClick={(e) => e.stopPropagation()}>
              {album.spine ? (rigWhy === 'chunk' ? t.gallery_rig_chunk : rigWhy === 'none' ? t.gallery_spine_none : rigWhy === 'isolation' ? t.gallery_spine_isolation : t.gallery_spine_error)
                : (rigWhy === 'chunk' ? t.gallery_rig_chunk : rigWhy === 'none' ? t.gallery_l2d_noplayer : rigWhy === 'isolation' ? t.gallery_l2d_isolation : t.gallery_l2d_error)}
              {rigWhy === 'chunk' && <button type="button" className="state-action" onClick={rigAgain}>{t.retry}</button>}
              {rigWhy === 'none' && isOwner() && <button type="button" className="state-action" onClick={() => openRigLibs()}>{t.gallery_rig_upload}</button>}
            </p>
          )}
          <PictureNote t={t} why={picWhy} onAgain={picAgain} />
          {/* Дальше некуда — стрелки в эту сторону нет (как в PicViewer) */}
          {target(view, -1) && <button type="button" className="lightbox-nav prev" aria-label={t.shelf_prev} onClick={(e) => { e.stopPropagation(); step(-1); }}><IconChevronLeft /></button>}
          {target(view, 1) && <button type="button" className="lightbox-nav next" aria-label={t.shelf_next} onClick={(e) => { e.stopPropagation(); step(1); }}><IconChevronRight /></button>}
          {pick && <ScenePick t={t} list={pick} anchor={pickAnchor} onPick={(n) => startScene(album, n)} onClose={() => setPick(null)} />}
          <div className="gallery-bar" onClick={(e) => e.stopPropagation()}>
            {/* Теги кадра — первой строкой панели; у анимации — первого кадра (размечен он) */}
            {tagsOn && tagged && <TagStrip game={game} file={album.anim ? album.files[0] : file} t={t} />}
            {plain && <VideoSeek el={vid.el} onSeek={vid.seek} onToggle={vid.toggle} label={t.gallery_sounds.seek} />}
            {animSeek && <FrameSeek index={view.index} count={album.files.length} onSeek={seekFrame} onCommit={seekDone} onToggle={togglePlay} label={t.gallery_sounds.seek} />}
            {plain && (
              <>
                <button type="button" className="gallery-play bar-vctl" onClick={vid.toggle} aria-label={vid.paused ? t.gallery_play : t.gallery_pause} data-tip={`${vid.paused ? t.gallery_play : t.gallery_pause} (${t.key_space_name} key)`}>
                  {vid.paused ? <IconPlay /> : <IconPause />}
                </button>
                <button type="button" className="gallery-play bar-vctl" aria-pressed={!vid.muted} onClick={vid.toggleMute} aria-label={vid.muted ? t.gallery_sound_on : t.gallery_sound_off} data-tip={vid.muted ? t.gallery_sound_on : t.gallery_sound_off}>
                  {vid.muted ? <IconMute /> : <IconSound />}
                </button>
              </>
            )}
            {/* Название альбома — на компьютере в панели; на телефоне его место — шапка листа «Ещё» */}
            <span className="gallery-where">{where && <span className="gallery-where-name">{where}</span>}</span>
            {/* Кнопки — одним блоком: на компьютере он «растворён» в панели (display: contents), на телефоне это одна строка во всю ширину */}
            <div className="bar-btns">
              {fit.keep.has('scene') && <button ref={watchRef} type="button" className="gallery-play" aria-haspopup={album.scenes ? 'dialog' : undefined} aria-expanded={album.scenes ? !!pick : undefined} aria-pressed={pick ? true : undefined} onClick={() => watch(album)}><IconScene /> {phone ? t.scene.watch_short : t.scene.watch}</button>}
              {/* «Пауза» и «Проиграть» стоят в одном месте и одной ширины (bar-swap): иначе кнопка меняла размер, и всё справа сдвигалось */}
              {fit.keep.has('play') && (
                <button type="button" className="gallery-play" onClick={togglePlay} data-tip={playing ? t.gallery_pause : t.gallery_play} data-tip-key={t.key_space_name}>
                  {playing ? <IconPause /> : <IconLoop />}
                  <span className="bar-swap"><span className={playing ? undefined : 'off'}>{t.gallery_pause}</span><span className={playing ? 'off' : undefined}>{t.gallery_play}</span></span>
                </button>
              )}
              {fit.keep.has('show') && (
                <button type="button" className="gallery-play" aria-pressed={show} onClick={() => setShow((on) => !on)}>
                  {show ? <IconPause /> : <IconSlides />} {t.favs_show}
                </button>
              )}
              {/* Секунды показа — одной кнопкой: нажатие меняет 3 → 5 → 10 → 20 */}
              {fit.keep.has('step') && <button type="button" className="gallery-play fav-step on" onClick={() => pickSeconds(nextStep(seconds, STEPS))} data-tip={t.favs_step_hint}>{t.favs_step(seconds)}</button>}
              {album.live2d && album.live2d.motions.length > 1 && (
                <BarChoose label={t.gallery_l2d_motion} value={view.index} options={album.live2d.motions.map((m, i) => ({ value: i, label: m[0], group: m[1], cell: motionCell(m[0]) }))}
                  grid={{ of: t.gallery_l2d_of, none: t.gallery_l2d_none, search: wordMotions(album.live2d.motions) ? t.gallery_l2d_search : null }}
                  onChange={(i) => { setPlaying(false); setView({ ...view, index: i }); }} />
              )}
              {album.live2d && album.live2d.exps.length > 0 && (
                <BarChoose label={t.gallery_l2d_expression} value={expNow}
                  options={[{ value: -1, label: t.gallery_l2d_expression_none }, ...album.live2d.exps.map((x, i) => ({ value: i, label: x }))]}
                  onChange={(i) => setL2dExp({ key: album.key, i })} />
              )}
              <span className="bar-gap" aria-hidden="true" />
              {slot === 'film' && <FilmBar t={t} sound={filmSound} title={frameScene?.title || ''} />}
              {slot === 'sound' && (
                <button type="button" className="gallery-play" aria-pressed={sound} onClick={toggleSound} aria-label={sound ? t.gallery_sound_off : t.gallery_sound_on} data-tip={sound ? t.gallery_sound_off : t.gallery_sound_on}>
                  {sound ? <IconSound /> : <IconMute />}
                </button>
              )}
              {/* «Заполнить» — где кадр оставляет поля сверху и снизу (телефон стоя); увеличили щипком — та же кнопка возвращает целиком */}
              {slot === 'fill' && <button type="button" className="gallery-play" aria-pressed={zoom.zoomed} aria-label={t.scene.fill} onClick={(e) => { e.stopPropagation(); e.currentTarget.blur(); fill.toggle(); }} {...tipOf(t.scene.fill, `${t.scene.fill_hint}.`)}><IconFillHeight /></button>}
              {/* Склейка «@cg/…» — тоже в избранное: её адрес — по составу слоёв, после пересборки тот же */}
              {heart && (
                <button type="button" className={`gallery-play gallery-fav${favs.has(favFile) ? ' on' : ''}`} aria-pressed={favs.has(favFile)} onClick={toggleFavNow}
                  aria-label={favLabel} {...tipOf(favLabel, favs.has(favFile) ? t.feel.tip.v_unfav : t.feel.tip.v_fav)}>
                  {favs.has(favFile) ? <IconHeart /> : <IconHeartLine />}
                </button>
              )}
              {full && <button type="button" className="gallery-play" onClick={fullscreen} aria-label={t.favs_fullscreen} data-tip={t.favs_fullscreen} data-tip-key="F"><IconExpand /></button>}
              <ViewerMore t={t} items={barItems} onPick={barAct} title={phone ? where : ''} btnRef={moreBtn} onOpen={setMoreOpen} />
            </div>
          </div>
          {/* Счёт — тихо в углу и гаснет вместе с панелью; × остаётся (gallery.css). Объявляется скринридеру, в показе — нет */}
          {/* Кино скрыли (H, два пальца) — вместо счёта тихая строка, почему показ стоит; она не гаснет */}
          {filmActive && hidden
            ? <span className="gallery-where-pos gallery-counter film-hid">{window.matchMedia?.('(pointer: coarse)').matches ? t.film.hidden_touch : <>{sound ? t.film.hidden_sound : t.film.hidden} <b>H</b> {t.film.back}</>}</span>
            : <span className="gallery-where-pos gallery-counter" aria-live={show ? 'off' : 'polite'}>{
              // Счёт — по местам, как листает стрелка (galleryStep.js): у файлов, которые движутся сами (GIF/APNG, петли), — «анимация i из n»,
              // у роликов — «ролик i из n»; у анимации из кадров — только альбом (кадр показывает полоса). Альбом один — о нём ни слова: «1 из 1»
              // ничего не сообщает (слова — в locales)
              (isRig(album) || clipCount(baseAlbums[view.album]) || (album.kind === 'animation' && !album.anim) ? t.gallery_moves_position : isVideo(file) ? t.gallery_clips_position : t.gallery_position)(view.album + 1, albums.length, ...(clipCount(baseAlbums[view.album]) ? [(view.clip || 0) + 1, clipCount(baseAlbums[view.album])] : album.anim ? [1, 1] : [view.index + 1, album.files.length]))}</span>}
          <button type="button" className="lightbox-close gallery-view-close" onClick={(e) => { e.stopPropagation(); close(); }} aria-label={t.gallery_back} data-tip={t.gallery_back} data-tip-key="Esc"><IconClose /></button>
        </div>
      )}
      {drift && <Suspense fallback={null}><DriftView t={t} start={drift} onLand={(f) => { setDrift(null); setLanded(f); }} onClose={() => { setDrift(null); close(); }} /></Suspense>}
      {landed && <Suspense fallback={null}><GameGalleryAgain game={{ id: landed.game, title: landed.title }} t={t} initialFile={landed.file} direct onClose={() => { setLanded(null); setSeconds(readStep()); }} /></Suspense>}
    </div>,
    container || document.body,
  );
};

export default GameGallery;
