import { Fragment, useState, useRef, useEffect, useLayoutEffect, useMemo, lazy, Suspense } from 'react';

import { usePlacement } from '../placement';
import { getCoverUrl, getMediaUrl } from '../coverUrl';

import { formatPlaytime, fmtSize, fmtVersion } from '../formatUnits';

import { launchGame, withIntro, launchSignal, enterGameFullscreen, leaveGameFullscreen, takeOverGame } from '../launchGame';
import { flightFrom, flyOpen, flyClose, flyCancel, reducedMotion, OPEN_MS } from '../windowFly';
import { createGate } from '../flyGate';

import { IconEdit, IconDownload, IconUpload, IconTrash, IconRefresh, IconImage, IconSearch, IconClose, IconChevronDown, IconChevronLeft, IconChevronRight, IconStarSolid, IconStarLine, IconPlay, IconCheck, IconMore, IconShelf, IconSaveDown, IconSaveUp, IconPatch, IconHistory, IconPlus, IconNote, IconNoteOff, IconSimilar, IconTranslate } from './icons';
import { Notice, Notices } from './GameNotice';
import { isRgss, engineName } from '../engine';
import GameEdit from './GameEdit';
// Открывают редко — грузим при первом открытии
const SaveHistory = lazy(() => import('./SaveHistory'));
const GameGallery = lazy(() => import('./GameGallery'));
import GameAbout from './GameAbout';
import AiTools from './AiTools';
import { useAbout } from '../gameAboutData';
import { useLockedGame } from '../foundScenes';
import { prefetchRecap } from '../recap';
import GameInside from './GameInside';
import GameCardPics from './GameCardPics';
import GameFiles from './GameFiles';
import GameNotes from './GameNotes';
import GameLists from './GameLists';
import { autoStatus } from '../gameStatus';

import { describeMeta, metaParts, lookupMissText } from '../formatRetry';
import { languageLine, languageName } from '../formatLanguage';
import { langsLabel } from '../catalogItems';
import { timeAgo } from '../formatAgo';
import { usePresence } from '../useClosing';
import { useSheetSwipe } from '../sheet';
import { useTabInk, useFadeOnChange } from '../tabInk';
import SheetHandle from './SheetHandle';
import { useLayer } from '../layers';
import { confirmDialog } from '../confirm';
import { errorText, httpError } from '../apiError';
import { flash, flashStars } from '../pulse';
import SrcMark from './SrcMark';
import { linkIcon, siteName, splitLinks } from '../gameLinks';
import GuidesPanel from './GuidesPanel';
import { forgetAsk } from '../askKept';
import PeoplePanel from './PeoplePanel';
import { usePeople } from '../peopleData';
import BrandMark from './BrandMark';
import CoverEmpty from './CoverEmpty';
import { shelfDaysLeft } from '../shelf';
import { isOwner, currentMe } from '../me';
import { useOthers, setGameHidden } from '../others';
import GameSeries from './GameSeries';
import ShotsPanel from './ShotsPanel';
import PathPanel from './PathPanel';
import { useShots } from '../shotsList';
import { isOwn } from '../momentShelves';
import LookupHelp from './LookupHelp';
import LookupLive from './LookupLive';
import TranslateBar from './TranslateBar';
import ContinueFrom from './ContinueFrom';
import TroubleLine from './TroubleLine';
import FoundSaves from './FoundSaves';
import { latestOf, launchPoint, loadResume, pickResume } from '../resumePoint';
import PicViewer from './PicViewer';
import { useTitleTheme } from '../titleTheme';
import StatLine from './StatLine';
import { savedStats, statsOfPeople } from '../heroineStats';
import { placeOf } from '../playProgress';
import { favoritesOf, useFavoriteTags } from '../favoriteTags';
import { sortTags } from '../tagOrder';
import { IconHeart, IconTogether, IconPeople, IconBan, IconEyeOff, IconSend, IconInfo } from './icons';
import FriendMailNotices from './FriendMailNotices';
import FriendSend from './FriendSend';
import FriendsHere from './FriendsHere';
import { useFriendsHere } from '../friendsHere';
import { changeHidden, plainTag, useHidden } from '../hiddenTags';
import { useKnownLangs } from '../knownLangs';
import MetaLine from './MetaLine';
import { tipOf } from '../richTip';
import useDone from '../useDone';
import DoneMark from './DoneMark';
import HelpLine from './HelpLine';
import Reveal from './Reveal';
import { useMedia } from '../useMedia';
import { usePlaying } from '../ghosts';
import PlayingNow from './PlayingNow';
import { galleryUrl, asset } from '../apiUrl';
import { DEMO } from '../demoHooks';

// Сколько тегов видно сразу. Раньше показывались все — по 27 крупных плашек, и
// блок прокручивался внутри окна, которое само прокручивается
const TAGS_SHOWN = 12;

// initial — с чего открыть: 'gallery', 'saves' (вкладка «Моменты» — так открывает кнопка «Сейвы» на главной) или номер скриншота (так открывает «Продолжить» на главной)
// Вкладки окна игры, по порядку: не больше пяти, пустых нет. «Перевод» вкладкой не стоит: он редкий и открывается из «Изменить» («Перевод
// игры…») временной вкладкой в конце ряда. «Выборы» — часть «Пути» (его отбор «Выборы»), «Сведения» с источниками и файлами — конец «Обзора»
// Есть ли в игре люди — с прошлого открытия окна: вкладка «Кто есть кто» тогда стоит на месте с первого кадра, а не вставляется после
// посадки и не двигает соседей. Первый раз ответа не знаем — место под вкладку держит пустышка (peopleWait)
const peopleSeen = new Map();
const MODAL_TABS = ['overview', 'people', 'path', 'shots', 'guides'];

// Телефон (до 700 px) — «⋯» лист снизу и уходит как лист, иначе как список под кнопкой
const moreKind = () => (window.matchMedia?.('(max-width: 700px)').matches ? 'sheet' : 'pop');

const GameModal = ({ game, index, initial, onClose, onUpdateGame, onPatch, onDelete, onShelve, onRestoreShelf, onShelfMatch, onTagClick, lists = [], onListOpen, onUploadNewVersion, onUploadPatch, onCreator, from, t, lang, showToast, series, onOpenGame, onSeries, onInvite }) => {
  // Правка, файлы игры, поиск данных и перевод — владельца (api/src/utils/access.js). Человеку этих кнопок нет
  const owner = isOwner();
  const playing = usePlaying(game.id);
  const [showAllTags, setShowAllTags] = useState(false);
  // «Не показывать такое» у тегов игры (hiddenTags.js): пока включено, нажатие на тег кладёт его в список человека или возвращает
  const [hidePick, setHidePick] = useState(false);
  const hid = useHidden();
  const toggleHidden = (tag, entry) => changeHidden(entry ? { remove: [entry] } : { add: [tag] })
    .then(() => showToast?.(entry ? t.hidden_returned(entry) : t.hidden_added(tag), 'success'), () => showToast?.(t.err_net, 'error'));
  // Звезда под курсором: подсвечиваем, какой будет оценка, ещё до клика
  const [hoverStar, setHoverStar] = useState(0);
  // Номер раскрытой картинки или null. Раньше кадр открывался новой вкладкой —
  // игру при этом приходилось терять из виду и возвращаться назад руками.
  const [lightbox, setLightbox] = useState(Number.isInteger(initial) ? initial : null);
  
  const importRef = useRef(null);
  const contentRef = useRef(null);

  // Окно вырастает из карточки (windowFly.js). Измеряем и запускаем до первой отрисовки, чтобы не мелькнуло
  // окно на своём месте; from берём один раз — при открытии, а не при каждой смене игры в окне
  const overlayRef = useRef(null);
  const ghostRef = useRef(null);
  const flight = useRef(null);
  const fromRef = useRef(from);
  // Полёт 240 мс — кадры дороже нескольких миллисекунд не успевают. Пока окно летит, ответы сервера не ставят состояние
  // (ворота: run откладывает, release применяет разом), а тяжёлое и невидимое (кадры, полоса перевода)
  // монтируется после посадки. Без полёта окно открыто сразу, ничего не ждёт. Размеры при этом не меняются:
  // места под отложенное остаются теми же (см. .screen-thumb.pending)
  const [gate] = useState(() => createGate(!from || reducedMotion()));
  const hold = gate.run;
  const [landed, setLanded] = useState(gate.open);
  useLayoutEffect(() => {
    const ctl = flyOpen({ overlay: overlayRef.current, win: contentRef.current, ghost: ghostRef.current }, fromRef.current);
    flight.current = ctl;
    const land = () => { gate.release(); setLanded(true); };
    // Страховка: анимация зависла (фоновая вкладка Safari, сбой WAAPI) — окно всё равно получает кадры и ответы
    // сервера. release и setLanded(true) повторно безвредны
    const guard = setTimeout(land, OPEN_MS + 300);
    if (ctl.phase === 'open') land(); else ctl.landed.then(land);
    return () => { clearTimeout(guard); flyCancel(ctl); };
  }, [gate]);
  // Окно выросло из карточки: сначала показываем её обложку (уже в кэше браузера), крупную — когда она расшифрована.
  // Иначе крупная грузилась бы заново посреди полёта, и всё под обложкой прыгало, когда она приходит
  const bigCover = getCoverUrl(game, 720);
  const [coverReady, setCoverReady] = useState(null);
  const [startCover] = useState(() => (from?.src ? { id: game.id, src: from.src } : null));
  useEffect(() => {
    if (!bigCover) return undefined;
    let alive = true;
    const im = new Image();
    im.src = bigCover;
    const done = () => { if (alive) hold(() => setCoverReady(bigCover)); };
    im.decode().then(done, done);
    return () => { alive = false; };
  }, [bigCover, hold]);
  // Перешли стрелкой на другую игру: карточка, из которой окно выросло, — уже не эта игра. Закрытие тогда
  // просто гаснет, а не сажает чужую обложку в старую карточку
  const openedId = useRef(game.id);
  useEffect(() => {
    if (game.id !== openedId.current && flight.current) flight.current.from = null;
  }, [game.id]);

  const handleCloseModal = () => flyClose(flight.current, onClose);

  const formatDate = (ms) => {
    if (!ms) return t.never;
    const locale = lang === 'en' ? 'en-US' : lang === 'de' ? 'de-DE' : 'ru-RU';
    return new Date(ms).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' });
  };

  const formatReleaseDate = (dateStr) => {
    if (!dateStr) return '—';
    if (/^\d{4}$/.test(dateStr)) return dateStr;
    try {
      const date = new Date(dateStr);
      if (!isNaN(date.getTime())) {
        const locale = lang === 'en' ? 'en-US' : lang === 'de' ? 'de-DE' : 'ru-RU';
        return date.toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' });
      }
    } catch { /* не дата — покажем как есть */ }
    return dateStr;
  };

  // Ссылка ведёт прямо на архив, но сначала HEAD: иначе отказ (два архива уже собираются, вход, 404) браузер
  // показал бы сорванной загрузкой «archive.json», а текст ошибки до человека не дошёл бы
  const handleArchive = async (e) => {
    e.preventDefault();
    setMoreOpen(false);
    const url = e.currentTarget.getAttribute('href');
    try {
      const res = await fetch(url, { method: 'HEAD' });
      if (!res.ok) { notify(errorText(t, httpError(res, {}), { byStatus: { 429: t.archive_busy } }), 'error'); return; }
    } catch {
      notify(t.err_net, 'error');
      return;
    }
    // Загрузку ведёт браузер: полоса, пауза, телефон
    const a = document.createElement('a');
    a.href = url;
    a.download = '';
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const notify = (msg, type = 'info') => {
    if (showToast) showToast(msg, type);
    else alert(msg);
  };

  const [isEditing, setIsEditing] = useState(false);
  // «Искать сейчас» нажата: запоминаем время последней проверки на момент нажатия.
  // Пока оно не сменилось, воркер ещё не записал новый итог — поиск идёт.
  // Вычисляем, а не сбрасываем эффектом: так не бывает лишнего прохода рендера.
  const [queuedFrom, setQueuedFrom] = useState(null);
  const searchQueued = queuedFrom !== null && (game.meta?.checkedAt || 0) === queuedFrom;

  const handleRescrape = async () => {
    setQueuedFrom(game.meta?.checkedAt || 0);
    try {
      const res = await fetch(`/api/games/${encodeURIComponent(game.id)}/rescrape`, { method: 'POST' });
      if (!res.ok) throw new Error();
    } catch {
      setQueuedFrom(null);
      showToast?.(t.err_net, 'error');
    }
  };
  // «Это она» в «Возможно, это она»: ссылка — к ссылкам игры, и поиск данных сразу по ней, как
  // после правки ссылок вручную (routes/games.js, /edit)
  const pickLink = async (url) => {
    try {
      const res = await fetch(`/api/games/${encodeURIComponent(game.id)}/edit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ link: [...splitLinks(game.link), url].join(',') }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw httpError(res, data);
      onUpdateGame(index, { ...game, ...data.game });
      // Сайты не ответили (сайт просит подождать) — ссылка всё равно добавлена, поиск по ней Mimikin повторит сам
      const miss = !data.found && lookupMissText(data, t, lang);
      notify(data.found ? t.lookup_picked : miss ? t.lookup_picked_later(miss) : t.lookup_picked_empty, data.found ? 'success' : 'info');
    } catch (e) {
      notify(errorText(t, e), 'error');
    }
  };
  const [isPlaying, setIsPlaying] = useState(false);
  // Какая кнопка запустила игру ('play' | 'continue' | 'together' | 'from'): пунктир «занята» бежит по ней, а не по всем сразу;
  // запуск удался — её значок на секунду становится отметкой (useDone)
  const [launchOf, setLaunchOf] = useState('');
  const [launched, markLaunched] = useDone();
  // Музыка титула: по умолчанию выключена, значок ноты в углу обложки; «Играть» и закрытие окна её затишают
  const theme = useTitleTheme(game.id, isPlaying, hold);
  const [isImporting, setIsImporting] = useState(false);
  // «Добавить в серию» из меню «⋯» открывает выбор игры в блоке серии на «Обзоре». Вместе с игрой: у другой выбор закрыт
  const [seriesAddFor, setSeriesAddFor] = useState(null);
  // «Моя игра» на телефоне свёрнута в строку над вкладками (game.css), на компьютере она видна всегда. Другая игра — снова свёрнута
  const [mineOpenFor, setMineOpenFor] = useState(null);
  const mineOpen = mineOpenFor === game.id;
  // Лёжа на телефоне (низкое широкое окно) строки «Моя игра» нет, а «своё» стоит в левой колонке всегда — условие то же, что в game.css
  const mineAlways = useMedia('(min-width: 701px) and (max-height: 500px)');
  // Телефон: кнопка музыки стоит в верхней полосе рядом с ✕, а не на обложке (там она лежала на картинке); условие то же, что в game.css
  const phone = useMedia('(max-width: 700px)');
  // Мелкая картинка (значок, кнопка: уже 400 px) не растягивается на всё окно, а стоит в своём размере на сцене (game.css). Какая картинка
  // мелкая, известно только после загрузки — запоминаем её адрес, чтобы у другой игры не осталось чужого признака. Временную
  // картинку с карточки (startCover) меряем по порогу 360: карточка просит w=360, сервер не увеличивает, значит уже 360 — это оригинал меньше,
  // и сцена не должна прыгать, когда придёт настоящая. naturalWidth 0 (SVG, ещё не разобрана) — не признак мелкой
  const [smallCover, setSmallCover] = useState(null);
  const mineShown = mineOpen || mineAlways;
  // «Друзья в этой игре»: читаем при открытии окна. Ответ сервера перечитывается сам, когда «показываю прогресс» меняется (saveOthers
  // кладёт его в me.others). Предложить «Показывать мой прогресс» окно игры не берётся: переключатель — в «Настройки → Для других»
  const friends = useFriendsHere(game, hold);
  // «Бэкап», «Импорт», «Удалить» — в меню «⋯»: нужны редко, а «Удалить» не должно стоять
  // рядом с частой кнопкой, где его легко нажать по ошибке
  const [moreOpen, setMoreOpen] = useState(false);
  // «Вместе…» в «⋯»: играть вместе, позвать, посоветовать и скрыть игру — второй страницей того же меню, а не четырьмя строками
  // сверху. Каждое открытие меню — с первой страницы
  const [moreView, setMoreView] = useState('main');
  // Вкладка правой колонки — вместе с игрой, для которой её выбрали: другая игра — снова «Обзор»
  const [tabOf, setTabOf] = useState({ id: game.id, key: initial === 'saves' ? 'shots' : initial?.who ? 'people' : 'overview' });
  // На полке файлов нет — переводить нечего: вкладки «Перевод» нет
  // Снимки, моменты и перемотка — и для вкладок, и для числа на «Моментах»
  const askedTab = tabOf.id === game.id ? tabOf.key : 'overview';
  const myShots = useShots(game.id, askedTab === 'path' || askedTab === 'shots' ? askedTab : '', hold, lang);
  // У игры, которую не запускали, «Путь» и «Моменты» — только абзац о том, что будет потом. Сейвы тоже считаем: импорт из «⋯» даёт комнату
  // воспоминаний, а её читает «Путь». На полке кнопки «Играть» и сейвов не читаем, поэтому вкладки там не прячем
  const hasPath = !!(game.shelf || game.lastPlayed || game.playtime) || (myShots.items || []).length > 0 || myShots.slots.length > 0;
  // Игра на RPG Maker XP, VX или VX Ace (engine.js): кадры, моменты, «Путь», выборы, перевод и «Играть вместе» держатся на движке
  // MV/MZ (rpg-fixes) — их кнопок и вкладок у неё нет, вместо них одна тихая строка в сообщениях. Остаются «Играть», сейвы и файлы
  const rgss = isRgss(game);
  // «Кто есть кто» (PeoplePanel.jsx) — сразу при открытии окна: вкладка видна, только если людей в игре нашлось. На полке файлов нет
  const people = usePeople(game.id, lang, !game.shelf, hold);
  // Ответа людей ещё нет — вкладку рисует флаг списка игр (hasPeople: сервер запомнил число людей), чтобы она встала вместе с другими.
  // Флага нет (игру ещё не открывали) — невидимая пустышка держит ширину (peopleWait), пока не придёт ответ
  const peopleOn = !game.shelf && (people.data ? !!people.data.people?.length : game.hasPeople === true);
  const peopleWait = !game.shelf && people.data === null && game.hasPeople == null && peopleSeen.get(game.id) !== false;
  // «Без спойлеров» — один переключатель на игру, в ряду вкладок: он закрывает и «Кто есть кто», и «Подсказки», и «Из игры» на «Обзоре».
  // «Кто есть кто» — по правилу галереи (useLockedGame): не начатую в Mimikin игру (ответ людей) закрывает только замок руками, смотрят,
  // кто в ней есть. «Подсказки» (платный ответ, названия сцен из статей) общий выбор закрывает всегда: о не начатой игре и спрашивают.
  // Поэтому переключатель на вкладке показывает её состояние, а запись одна — замок или «открыта» этой игры
  const [peopleLock, setPeopleLock] = useLockedGame(game.id, people.data?.started);
  const [hintLock, setHintLock] = useLockedGame(game.id);
  // «О чём игра»: описание на «Обзоре» и кнопка «Пересказать» в «Подсказках» читают один ответ
  const about = useAbout(game, lang, hold);
  useEffect(() => { if (!game.shelf && people.data !== null) peopleSeen.set(game.id, peopleOn); }, [game.id, game.shelf, people.data, peopleOn]);
  // Числа героини, что сервер привязал к людям («Её числа» на её странице), в «Моей игре» не повторяются: там — общие
  // Пока список людей не пришёл, строки нет: иначе числа показались бы и тут же пропали, когда их забрал лист героини
  // Строка «Продолжить» уже говорит, когда играли и где остановились, — «Моя игра» этого не повторяет. Пока ответа нет, место под
  // строкой держит ContinueFrom (у игры с сейвом), так что и здесь считаем её уже стоящей
  const resume = myShots.items ? latestOf(pickResume(myShots.slots, myShots.items), t) : null;
  const continues = !game.shelf && !rgss && (myShots.items ? !!resume : !!game.progress);
  // Наигранное строка называет только у сейва, и то если игра пишет в него своё время: у момента и «Где вышли» там, что это и когда
  const resumeSlot = resume?.slot ? myShots.slots.find((s) => s.key === resume.slot) : null;
  const playtimeAbove = continues && (!resume || !!formatPlaytime(resumeSlot?.current?.summary?.playtime, t));
  const heroine = !game.shelf && people.data === null ? [] : savedStats(game, lang, { skip: statsOfPeople(people.data?.people) });
  // Свёрнутая «Моя игра» — по важности: что не влезло в строку, уходит с конца (.mine-fold-facts)
  const mineFacts = [
    !playtimeAbove && formatPlaytime(game.playtime, t) && <span key="time" className="mine-fold-time">{formatPlaytime(game.playtime, t)}</span>,
    // Заметка свёрнута вместе со своим: без значка казалось бы, что она пропала
    game.notes && <span key="note" className="mine-fold-note" role="img" aria-label={t.notes_label}><IconEdit /></span>,
    // Состояние героини — два главных числа без сдвига: полностью оно под раскрытой строкой
    heroine.length > 0 && <span key="stats" className="mine-fold-stats" data-tip={t.heroine_title}>{heroine.slice(0, 2).map((x) => `${x.name} ${x.value.toLocaleString(lang === 'en' ? 'en-US' : lang === 'de' ? 'de-DE' : 'ru-RU')}`).join(', ')}</span>,
  ].filter(Boolean);
  // Временная вкладка «Перевод ×»: только владельцу и не на полке (как раньше вкладка); закрыть — вернуться на ту, откуда открыли
  const [tlOpenFor, setTlOpenFor] = useState(null);
  const tlTab = tlOpenFor === game.id && !game.shelf && owner;
  const tabs = [...MODAL_TABS.filter((key) => ((key !== 'path' && key !== 'shots') || (hasPath && !rgss)) && (key !== 'people' || peopleOn)), ...(tlTab && !rgss ? ['translate'] : [])];
  const tab = tabOf.id === game.id && tabs.includes(tabOf.key) ? tabOf.key : 'overview';
  const [spoilLock, setSpoil] = tab === 'guides' ? [hintLock, setHintLock] : [peopleLock, setPeopleLock];
  const setTab = (key) => setTabOf({ id: game.id, key });
  const tlBack = useRef('overview');
  // Телефон: вкладки стоят низко, и после нажатия видна лишь верхушка новой вкладки — ставим ленту наверх окна (под полосу с
  // крестиком). Только после нажатия человека: смена игры и стрелки с клавиатуры окно не двигают
  // Кнопка «Сейвы» на главной открывает окно сразу на «Сейвах игры» — на телефоне ленту вкладок тоже сразу наверх.
  // «Другое место…» — каждый раз: поднимает ленту и сбрасывает полку на «Мои» (other — счётчик нажатий, он же ключ ShotsPanel)
  const tapped = useRef(initial === 'saves');
  const [other, setOther] = useState(0);
  const openTranslate = () => { if (tab !== 'translate') tlBack.current = tab; tapped.current = true; setTlOpenFor(game.id); setTab('translate'); };
  const closeTranslate = () => { setTlOpenFor(null); if (tab === 'translate') setTab(tlBack.current); };
  // «Кто есть кто»: кто выбран и чья страница открыта — здесь, а не во вкладке: вкладка снимается при смене, а открыть её сразу на
  // человеке просят и галерея («Её страница» у ряда «Кто в сцене»), и «Спросить игру» (имя в ответе). Вместе с игрой: другая — с начала
  const [whoOf, setWhoOf] = useState({ id: game.id, pid: initial?.who || '', page: initial?.who || '' });
  const who = whoOf.id === game.id ? whoOf : { pid: '', page: '' };
  const openPerson = (pid, page = false) => { tapped.current = true; setWhoOf({ id: game.id, pid, page: page ? pid : '' }); setTab('people'); };
  const tabsRef = useRef(null);
  const panelRef = useRef(null);
  // Одна золотая черта переезжает под выбранную вкладку; новое содержимое коротко проявляется (motion.css, tabInk.js)
  useTabInk(tabsRef, tab);
  useFadeOnChange(panelRef, tab);
  // Последний ответ «Спросить игру» живёт, пока открыто окно этой игры (AskGame.jsx)
  useEffect(() => () => forgetAsk(game.id), [game.id]);
  useEffect(() => {
    if (!tapped.current) return;
    tapped.current = false;
    const bar = tabsRef.current;
    const box = bar?.closest('.modal-header');
    // Телефон — после любого нажатия; компьютер — только «Кто есть кто» (вкладка высокая, её сцены и лица уходили за край), остальные
    // вкладки не двигают окно: «Продолжить» и плашка версии остаются на виду
    if (!bar || !box) return;
    // Телефон лёжа: лента липкая сверху окна (game.css). «Кто есть кто» прокручивает к панели под лентой, остальные вкладки — к началу
    if (window.matchMedia?.('(max-height: 500px) and (orientation: landscape) and (min-width: 701px)').matches) {
      const panel = box.querySelector('#modal-tab-panel');
      if (tab !== 'people') box.scrollTop = 0;
      else if (panel) box.scrollTop += panel.getBoundingClientRect().top - bar.getBoundingClientRect().bottom - (parseFloat(getComputedStyle(bar).marginBottom) || 0);
      return;
    }
    if (tab !== 'people' && !window.matchMedia?.('(max-width: 700px)').matches) return;
    // top липкой ленты отсчитывается от внутреннего края поля окна (padding), его прибавляем
    const stick = (parseFloat(getComputedStyle(bar).top) || 0) + (parseFloat(getComputedStyle(box).paddingTop) || 0);
    box.scrollTop += bar.getBoundingClientRect().top - box.getBoundingClientRect().top - stick;
  }, [tab, other]);
  // Лента вкладок листается вбок (на телефоне «Прохождения» и «Перевод» уходят за край): затухание у того края,
  // за которым ещё есть вкладки, — как у чипов статусов (StatusChips). Отметка в data-fade, без перерисовки
  useEffect(() => {
    const el = tabsRef.current;
    if (!el) return undefined;
    const update = () => {
      const fade = [];
      if (el.scrollLeft > 4) fade.push('left');
      if (el.scrollLeft + el.clientWidth < el.scrollWidth - 4) fade.push('right');
      el.dataset.fade = fade.join(' ');
    };
    const resize = new ResizeObserver(update);
    resize.observe(el);
    el.addEventListener('scroll', update, { passive: true });
    return () => { resize.disconnect(); el.removeEventListener('scroll', update); };
  }, [isEditing, game.id]);
  // Прокрутили окно — крестик получает сплошную полосу: иначе он ложится поверх «Играть» и текста под ним
  // Помним, для какой игры и режима прокрутили: другая игра или правка и обратно — окно снова наверху
  const [scrolledAt, setScrolledAt] = useState(null);
  const viewKey = `${game.id}:${isEditing}`;
  const scrolled = scrolledAt === viewKey;
  // Картинки, которые не загрузились (файла нет): браузер рисовал на их месте подпись и пустую рамку — вместо обложки
  // ставим заглушку, кадр не показываем
  const [badImg, setBadImg] = useState({});
  const markBad = (src) => setBadImg((m) => (m[src] ? m : { ...m, [src]: true }));
  const shots = (game.screens || []).map((src, i) => ({ src, i })).filter((x) => !badImg[x.src]);
  // Стрелки по вкладкам — как у любого списка вкладок: фокус и выбор вместе
  const onTabsKey = (e) => {
    const at = tabs.indexOf(tab);
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const next = tabs[(to + tabs.length) % tabs.length];
    setTab(next);
    tabsRef.current?.querySelector(`#tab-${next}`)?.focus();
  };
  // «Ранее в игре» (recap.js): окно игры, в которую уже играли, открыли — сервер заранее готовит пересказ, если человек давно не
  // играл и владелец это включил; к запуску (рамка, RecapPlate) он уже готов. Ответ здесь не нужен
  useEffect(() => { if (game.lastPlayed) prefetchRecap(game.id, lang); }, [game.id, game.lastPlayed, lang]);
  // «Моменты»: число на вкладке — свои моменты (перемотку игра ставит сама, кадры без сейва — не моменты; сейвы игры — на своей полке)
  // Перечитываем, когда открывают «Путь» или «Моменты»: после игры там новые точки («Путь» по ним знает, откуда можно играть)
  const shotsCount = (myShots.items || []).filter(isOwn).length;
  // Идёт ли перевод этой игры (сообщает TranslateBar) — точка на ярлыке «Перевод»
  const [tlRun, setTlRun] = useState({ id: null, on: false });
  const tlRunning = tlRun.id === game.id && tlRun.on;
  // На какой язык игру переводит Mimikin (включён в полосе «Перевод») — чипом под названием
  const [mimikin, setMimikin] = useState({ id: null, lang: null });
  const mimikinTl = mimikin.id === game.id ? mimikin.lang : null;
  // «История сейвов» — вместо сведений об игре, пока открыта
  // «История сейвов» — с полки «Сейвы игры» (прежние версии слота)
  const [historyOpen, setHistoryOpen] = useState(false);
  // Галерея из файлов игры — поверх всего окна
  const [galleryOpen, setGalleryOpen] = useState(initial === 'gallery' && !isRgss(game));
  const [galleryTag, setGalleryTag] = useState('');   // открыли галерею тегом из «Что на картинках»
  const [galleryAt, setGalleryAt] = useState(null);   // открыли кадром «Из игры» в карточке: { file, album } — галерея сразу на нём (GameGallery, initialFile)
  const [galleryWho, setGalleryWho] = useState(null);   // открыли из ленты сцен человека в «Кто есть кто» (GameGallery, initialWho)
  // «Посоветовать» / «Отправить картинку»: { mode: 'recommend' } или { mode: 'picture', pic: { kind, ref, src } }
  const [send, setSend] = useState(null);
  const closeGallery = () => { setGalleryOpen(false); setGalleryTag(''); setGalleryWho(null); setGalleryAt(null); };
  // Люди игры для галереи: ключ → { name, gender, met, scenes } — чьи подписи в ряду «Кто в сцене» и можно ли вести к нему под замком
  // useMemo: новый Map на каждую отрисовку заставлял галерею пересчитывать подписи и группы при каждом опросе списка
  const persons = useMemo(() => (peopleOn && people.data?.people ? new Map(people.data.people.map((p) => [p.id, { name: p.name, gender: p.gender, met: !!p.met, scenes: p.scenes, cast: p.cast }])) : null), [peopleOn, people.data]);
  // Любимые теги («Настройки → Общие») — первыми в списке тегов и с сердцем
  const favorites = useFavoriteTags();
  const favTags = favoritesOf(game.tags, favorites);
  // Игра на языке, который человек знает, — полосу перевода не показываем, пока не попросит
  const knownLangs = useKnownLangs();
  // Окно их не спрашивает: ответ шёл мимо ворот и перерисовывал окно посреди полёта. Хранилище заполняется
  // вместе с играми (App.jsx), так что полоса перевода после посадки знает язык с первого кадра
  const knownLang = knownLangs.includes(game.textLang?.main);
  // Любимые — группой первыми: они в золоте и должны быть видны до «Ещё N». Обе группы — по алфавиту, цифры первыми
  const orderedTags = sortTags(game.tags, { first: (tag) => favTags.includes(tag) });
  const moreRef = useRef(null);
  // Меню «⋯» уходит коротко (на телефоне — листом вниз), а не пропадает; за ручку и шапку его тянут вниз (sheet.js)
  const [moreShown, moreLeaving] = usePresence(moreOpen, moreKind);
  const moreListRef = useRef(null);
  // Меню «⋯» на компьютере встаёт вниз или вверх — где помещается (placement.js); окно к нему не крутим
  usePlacement(moreListRef, moreShown);
  useSheetSwipe(moreListRef, () => setMoreOpen(false), moreShown);
  // Сменилась страница «⋯» («Вместе…» и назад) — фокус на её первый пункт: нажатая строка ушла, клавиатура не должна теряться
  const moreViewWas = useRef(moreView);
  useEffect(() => {
    if (moreViewWas.current === moreView) return;
    moreViewWas.current = moreView;
    if (moreOpen) moreListRef.current?.querySelector('.modal-more-item')?.focus();
  }, [moreView, moreOpen]);
  useEffect(() => {
    if (!moreOpen) return undefined;
    const onDown = (e) => { if (!moreRef.current?.contains(e.target)) setMoreOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
    };
  }, [moreOpen]);
  // Пункт меню «⋯»: меню закрыть, действие выполнить
  const runMore = (fn) => { setMoreOpen(false); fn(); };
  // «Скрыть игру от других»: вас в ней не видно и прогресс не показывается. Пункт-переключатель на странице «Вместе…»; меню остаётся
  // открытым, чтобы новое состояние было видно (поэтому не runMore). Нужен, только когда в библиотеке есть другие люди
  const others = useOthers();
  const gameHidden = others.hidden.includes(game.id);
  const switchGameHidden = async () => {
    try {
      await setGameHidden(game.id, !gameHidden);
      showToast?.(gameHidden ? t.others.game_shown : t.others.game_hidden, 'success');
    } catch (err) { showToast?.(errorText(t, err), 'error'); }
  };

  // Прежние версии, отложенные при обновлении игры: сколько места занимают — узнаём, когда открыли «Изменить» (их пункты — там)
  const [oldSize, setOldSize] = useState(0);
  // Последняя прежняя версия ушла в запас из-за патча — «Вернуть» тогда значит «убрать патч»
  const [oldPatch, setOldPatch] = useState('');
  useEffect(() => {
    if (!owner || !isEditing || !game.oldVersions) return;
    fetch(`/api/games/${encodeURIComponent(game.id)}/old`)
      .then((res) => res.json())
      .then((data) => {
        const versions = data.versions || [];
        setOldSize(versions.reduce((sum, v) => sum + v.size, 0));
        setOldPatch(versions.at(-1)?.patch || '');
      })
      .catch(() => {});
  }, [owner, isEditing, game.id, game.oldVersions]);
  // Есть ли сейвы Mimikin для архива: только тогда предлагаем выбор «с сейвами / без»
  const [archiveSaves, setArchiveSaves] = useState({ id: null, n: 0 });
  useEffect(() => {
    if (!owner || !moreOpen) return;
    fetch(`/api/games/${encodeURIComponent(game.id)}/archive-info`)
      .then((res) => res.json())
      .then((data) => setArchiveSaves({ id: game.id, n: data.saves || 0 }))
      .catch(() => {});
  }, [owner, moreOpen, game.id]);
  const hasArchiveSaves = archiveSaves.id === game.id && archiveSaves.n > 0;
  const handleRestoreOld = async () => {
    if (!(await confirmDialog({ title: t.old_restore_title, name: game.displayTitle || game.title, text: t.old_restore_text, confirmLabel: t.saves_restore }))) return;
    try {
      const res = await fetch(`/api/games/${encodeURIComponent(game.id)}/old/restore`, { method: 'POST' });
      if (!res.ok) throw httpError(res, await res.json().catch(() => ({})));
      notify(t.old_restored, 'success');
    } catch (e) {
      notify(errorText(t, e), 'error');
    }
  };
  const handleDeleteOld = async () => {
    if (!(await confirmDialog({ title: t.old_delete_title, name: game.displayTitle || game.title, text: t.old_delete_text, confirmLabel: t.old_delete(oldSize ? fmtSize(oldSize, t) : ''), danger: true }))) return;
    try {
      const res = await fetch(`/api/games/${encodeURIComponent(game.id)}/old`, { method: 'DELETE' });
      if (!res.ok) throw new Error();
      notify(t.old_deleted, 'success');
      onUpdateGame(index, { ...game, oldVersions: 0 });
    } catch {
      notify(t.err_net, 'error');
    }
  };

  // Правка (GameEdit) — поверх сведений. Пока в ней есть несохранённое, окно игры не закрывается
  // крестиком или кликом мимо молча, а спрашивает, как и сама правка на «Отмену»
  const dirtyRef = useRef(false);
  const requestClose = async (keepOpen) => {
    const leave = !dirtyRef.current || await confirmDialog({
      title: t.edit_discard_title, name: game.displayTitle || game.title, text: t.edit_discard_text,
      confirmLabel: t.edit_discard, cancelLabel: t.edit_keep, danger: true,
    });
    if (leave) handleCloseModal();
    else keepOpen?.();
  };

  const handleBackup = () => {
    // Выгрузка сейвов — переход по адресу /api/…, который перехватить нечем: в демо вместо него заметка
    if (DEMO && window.mimikinDemo.stop('download')) return;
    // Бэкенд ждет путь /export/:id (с учетом префикса роутера это /api/saves/export/).
    // id — имя папки игры: «#» и «%» в нём без кодирования обрезали бы или ломали адрес
    window.location.assign(`/api/saves/export/${encodeURIComponent(game.id)}`);
  };

  const handleImportSelect = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setIsImporting(true);
    const formData = new FormData();
    formData.append('saves', file);
    try {
      const res = await fetch(`/api/saves/import/${encodeURIComponent(game.id)}`, { method: 'POST', body: formData });
      const data = await res.json();
      if (data.success) {
        notify(data.skipped ? t.import_skipped(data.skipped) : t.import_success, 'success');
        onUpdateGame(index, game);
      } else {
        notify(errorText(t, httpError(res, data), { fallback: t.import_fail }), 'error');
      }
    } catch {
      notify(t.err_net, 'error');
    } finally {
      setIsImporting(false);
      e.target.value = '';
    }
  };

  // «Играть» — всегда как обычно, с титульного экрана. Продолжают строкой «Продолжить» под рядом действий (ContinueFrom):
  // одно слово — одно дело, и на главной «Продолжить» зовётся так же
  const handlePlay = () => playFrom({}, 'play');
  // Строка «Продолжить»: с самого свежего сейва или момента (как карточка «Продолжить» на главной). Точку спрашиваем заново
  // в миг нажатия, а не берём из строки: окно могло долго стоять открытым, а игра — сохраниться с другого устройства
  const continueLast = async () => {
    enterGameFullscreen();
    setIsPlaying(true);
    setLaunchOf('continue');
    try {
      // Обложка окна растёт в экран игры сразу на нажатии, не дожидаясь ответа сервера (LaunchIntro)
      await withIntro(game, flightFrom(contentRef.current?.querySelector('#modal-cover')), async () => {
        await takeOverGame(game, launchSignal());
        const point = latestOf(await loadResume(game.id, launchSignal()), t);
        await launchGame(game, (updated) => onUpdateGame(index, updated), launchPoint(point));
      });
      markLaunched('continue');
    } catch (e) {
      leaveGameFullscreen();   // игра не открылась — из полного экрана выходим, как в startGame (App.jsx)
      notify(errorText(t, e), 'error');
    }
    // Игра открылась в рамке поверх — строка снова доступна, когда из неё вернутся
    setIsPlaying(false);
  };
  // «Играть вместе»: запуск, как у «Играть» (с титула — продолжает только строка «Продолжить»), и сразу панель комнаты —
  // позвать своё устройство или людей (TogetherPanel)
  const playTogether = async () => {
    enterGameFullscreen();
    setIsPlaying(true);
    setLaunchOf('together');
    try {
      await withIntro(game, flightFrom(contentRef.current?.querySelector('#modal-cover')), () => launchGame(game, (updated) => onUpdateGame(index, updated), { together: true }));
      markLaunched('together');
    } catch (e) {
      leaveGameFullscreen();   // игра не открылась — из полного экрана выходим, как в startGame (App.jsx)
      notify(errorText(t, e), 'error');
    }
    setIsPlaying(false);
  };
  // Сразу на сейве или моменте (вкладка «Моменты», «Играть отсюда»): { slot } или { mark }; {} — с титула
  const playFrom = async (where, by = 'from') => {
    enterGameFullscreen();
    setIsPlaying(true);
    setLaunchOf(by);
    try {
      await withIntro(game, flightFrom(contentRef.current?.querySelector('#modal-cover')), () => launchGame(game, (updated) => onUpdateGame(index, updated), where));
      markLaunched(by);
    } catch (e) {
      leaveGameFullscreen();   // игра не открылась — из полного экрана выходим, как в startGame (App.jsx)
      notify(errorText(t, e), 'error');
    }
    setIsPlaying(false);
  };

  // Удаление живёт здесь, а не на карточке: там корзина стояла вплотную к звезде
  // «Избранное», и промахнуться было проще простого
  const handleDelete = async () => {
    if (await onDelete?.(game)) handleCloseModal();
  };

  // «На полку» (App.jsx, handleShelveGame): окно остаётся открытым — сразу видно, что стало и как вернуть.
  // На полке: файлы ещё в корзине — «Вернуть» кладёт их назад; нет — свой архив
  const shelf = game.shelf || null;
  const shelfDays = shelfDaysLeft(game);
  const shelfFiles = shelfDays > 0;
  const [shelfBusy, setShelfBusy] = useState(null);
  const restoreShelf = async () => {
    const id = game.id;
    setShelfBusy(id);
    await onRestoreShelf?.(shelf.key);
    setShelfBusy((v) => (v === id ? null : v));
  };
  const busyShelf = shelfBusy === game.id;
  // «Похоже, это … с полки» (App.jsx, handleShelfMatch): «это она» — окно переходит на ту игру, она снова на месте
  const [matchBusy, setMatchBusy] = useState(null);
  const answerMatch = async (accept) => {
    const id = game.id;
    setMatchBusy(id);
    await onShelfMatch?.(game, accept);
    setMatchBusy((v) => (v === id ? null : v));
  };

  // Слои окна (layers.js): Escape и «назад» закрывают верхний — картинку, галерею, меню «⋯»,
  // историю сейвов или правку (у неё свой слой, GameEdit), а уже потом само окно. Фокус при
  // открытии — на «Играть»: Enter сразу запускает игру
  useLayer(contentRef, requestClose, { focus: '#modal-play-btn' });
  // На телефоне окно закрывается жестом вниз за обложку или верхнюю полосу (sheet.js, zone); при правке — нет
  useSheetSwipe(contentRef, (keep) => requestClose(keep), !isEditing, '.modal-cover-wrapper, .modal-actions-top');
  useLayer(contentRef, () => { setHistoryOpen(false); myShots.reload(); }, { active: historyOpen });
  // История сейвов открывается из «Моментов», то есть из середины прокрутки, — показываем её с начала
  useEffect(() => {
    if (historyOpen) contentRef.current?.querySelector('.modal-header')?.scrollTo({ top: 0 });
  }, [historyOpen]);
  useLayer(moreRef, () => setMoreOpen(false), { active: moreOpen, history: false, trap: false, focus: '.modal-more-item' });

  // Повторный клик по той же звезде снимает оценку
  const rate = (n) => onPatch(game.id, { rating: game.rating === n ? 0 : n });

  // --- НОВАЯ ЛОГИКА ОПРЕДЕЛЕНИЯ САЙТА ДЛЯ ССЫЛКИ ---
  // Подписи в локалях — с двоеточием («Разработчик:»): в парах и сетке оно лишнее
  const plain = (label) => String(label).replace(/:\s*$/, '');

  // Источники игры для вкладки «Сведения» (карточки) и строки «Данные: …» в «Обзоре». Ссылка — из ссылок игры;
  // info — что известно с этого сайта, hint — подсказка
  const sources = (() => {
    const links = splitLinks(game.link);
    const find = (re) => links.find((u) => re.test(u)) || '';
    const list = [
      { key: 'steam', name: 'Steam', url: find(/steampowered\.com\//), icon: asset('/steam-logo.png'), info: '' },
      { key: 'vndb', name: 'VNDB', url: find(/vndb\.org\//), icon: asset('/vndb-logo.png'), info: '' },
      { key: 'itch', name: 'itch.io', url: find(/\.itch\.io\//), icon: asset('/itch-logo.svg'), info: '' },
    ];
    // Прочие ссылки игры — тоже карточками, после известных
    const known = new Set(list.map((x) => x.url).filter(Boolean));
    const other = [...new Set(links)].filter((u) => !known.has(u)).map((u) => ({ key: u, name: siteName(u), url: u, icon: linkIcon(u), info: '' }));
    return [...list.filter((x) => x.url), ...other, ...list.filter((x) => !x.url)];
  })();

  // Страница «Вместе…» меню «⋯». Один пункт (в библиотеке никого больше нет — только «Играть вместе» со своими устройствами)
  // стоит прямо в меню, своей страницы ради него нет
  const shared = !!currentMe()?.shared;
  const peopleItems = shelf ? [] : [
    !rgss && <button key="together" type="button" role="menuitem" className="modal-more-item act-together" disabled={isPlaying} onClick={() => runMore(playTogether)}><IconTogether />{t.together.play}</button>,
    // Позвать можно, пока в библиотеке есть другие люди; игру запускать не нужно («Рядом»)
    shared && !rgss && <button key="invite" type="button" role="menuitem" className="modal-more-item act-invite" onClick={() => runMore(() => onInvite?.(game))}><IconPeople />{t.invite.menu}</button>,
    // Совет — одному человеку, кому игра открыта; окно спросит, кому
    shared && <button key="recommend" type="button" role="menuitem" className="modal-more-item act-recommend" onClick={() => runMore(() => setSend({ mode: 'recommend' }))}><IconSend />{t.friendmail.menu_recommend}</button>,
    shared && (
      <button key="hide" type="button" role="menuitemcheckbox" aria-checked={gameHidden} className="modal-more-item switch" data-others="hide-game" data-tip={t.others.game_hide_tip} onClick={switchGameHidden}>
        <IconEyeOff /><span>{t.others.game_hide}</span><span className="others-knob" aria-hidden="true" />
      </button>
    ),
  ].filter(Boolean);
  // Что правит игру как файлы и её место в библиотеке — в окне «Изменить», под карточкой (GameEdit): раньше это была середина «⋯» из
  // 14 пунктов. Правка сначала закрывается (с вопросом, если в ней несохранённое), потом действие: перевод, серия и полка видны в окне
  const editTools = !owner ? [] : [
    !shelf && { key: 'update', icon: <IconRefresh />, label: t.update_menu },
    !shelf && { key: 'patch', icon: <IconPatch />, label: t.patch_game },
    !shelf && game.oldVersions > 0 && { key: 'old', icon: <IconHistory />, label: oldPatch ? t.old_restore_patch(oldPatch.replace(/\.(zip|7z|rar)$/i, '')) : t.old_restore },
    // Перевод игры — временная вкладка в конце ряда; идёт перевод — точка и здесь
    !shelf && !rgss && { key: 'translate', icon: <IconTranslate />, label: t.translate_menu, dot: tlRunning ? t.tl_state.queued : '' },
    !series && { key: 'series', icon: <IconPlus />, label: t.series_add },
    !shelf && { key: 'shelf', icon: <IconShelf />, label: t.shelf_btn },
    game.oldVersions > 0 && { key: 'old-delete', icon: <IconTrash />, label: t.old_delete(oldSize ? fmtSize(oldSize, t) : ''), danger: true },
  ].filter(Boolean);
  const runTool = (key) => ({
    update: () => onUploadNewVersion?.(game),
    patch: () => onUploadPatch?.(game),
    old: handleRestoreOld,
    translate: openTranslate,
    series: () => { setTab('overview'); setSeriesAddFor(game.id); },
    shelf: () => onShelve?.(game),
    'old-delete': handleDeleteOld,
  })[key]?.();

  const coverUrl = getCoverUrl(game, 720);
  // Кнопка музыки игры: на компьютере в углу обложки, на телефоне — в верхней полосе (одна разметка, место выбирает phone)
  const themeBtn = theme.has && (
    <button type="button" className={`theme-toggle${phone ? ' bar-music' : ''}${theme.on ? ' on' : ''}`} aria-pressed={theme.on} aria-label={t.theme_music} {...tipOf(t.theme_music, theme.on ? t.theme_music_off : t.theme_music_on)} onClick={theme.toggle}>{theme.on ? <IconNote /> : <IconNoteOff />}</button>
  );

  return (
    <div ref={overlayRef} className="modal-overlay active game-overlay" onClick={() => requestClose()}>
      {from && <img ref={ghostRef} className="modal-ghost" alt="" aria-hidden="true" />}
      <div
        ref={contentRef}
        className={`modal-content${isEditing ? ' editing' : ''}`}
        data-tab={isEditing ? undefined : tab}
        role="dialog"
        aria-modal="true"
        aria-labelledby={isEditing ? 'edit-title' : 'modal-title'}
        tabIndex={-1}
        onClick={e => e.stopPropagation()}
      >
        
        {/* В углу остаётся только крестик — его там ищут по привычке в любом окне.
            Шестерёнка висела рядом и заезжала на длинное название: теперь это
            обычная кнопка «Изменить» в ряду с остальными действиями над игрой */}
        <div className={`modal-actions-top${scrolled ? ' scrolled' : ''}`}>
          {/* Прокрутили (телефон, game.css): в полосе — маленькая ▶ и название, играть можно из любого места окна. То же действие, что
              «Играть» ниже, поэтому и платные правила те же. С полки играть нечем, там своя кнопка — в полосе её нет */}
          {scrolled && !shelf && !isEditing && (
            <>
              <button type="button" className="bar-play" aria-label={t.play} disabled={isPlaying} onClick={handlePlay}><IconPlay /></button>
              <span className="bar-title" aria-hidden="true">{game.displayTitle || game.title}</span>
            </>
          )}
          {theme.has && phone && !isEditing && themeBtn}
          <button type="button" className="modal-close" aria-label={t.close} data-tip={t.close} onClick={() => requestClose()}><IconClose /></button>
        </div>

        {isEditing ? (
          <GameEdit
            game={game} index={index} contentRef={contentRef} dirtyRef={dirtyRef}
            t={t} lang={lang} notify={notify} onUpdateGame={onUpdateGame} tools={editTools} onTool={runTool}
            onDone={() => setIsEditing(false)}
          />
        ) : (
        <div className="modal-header" onScroll={(e) => setScrolledAt(e.currentTarget.scrollTop > 8 ? viewKey : null)}>
          {/* Левая колонка — только обложка («Моя игра» — в правой, после «Продолжить»). Источники и файлы — в «Сведениях». На компьютере (game.css)
              колонки растворены: обложка слева от названия и действий, «Моя игра» — строкой под ними, раскрывается на месте во всю ширину окна */}
          <div className="modal-body">
          <aside className={`modal-side${historyOpen ? ' history' : ''}`}>
            <div className={`modal-cover-wrapper${smallCover && smallCover === coverUrl ? ' small' : ''}`}>
              {coverUrl && !badImg[coverUrl] ? (
                <img id="modal-cover" src={coverReady !== coverUrl && startCover?.id === game.id ? startCover.src : coverUrl} alt={game.displayTitle || game.title} decoding="async" onLoad={(e) => { const w = e.currentTarget.naturalWidth; const real = e.currentTarget.getAttribute('src') === coverUrl; if (w) setSmallCover(w < (real ? 400 : 360) ? coverUrl : null); }} onError={() => markBad(coverUrl)} />
              ) : (
                <CoverEmpty className="cover-placeholder modal-placeholder" size={64} />
              )}
              {/* Только значок: слово на обложке закрывало картинку. Оно — в aria-label и подсказке, а на телефоне — в строке под рядом (HelpLine) */}
              {theme.has && !phone && themeBtn}
            </div>
          </aside>

          <div className="modal-info">
            {historyOpen ? (
              <Suspense fallback={null}><SaveHistory
                game={game}
                t={t}
                lang={lang}
                notify={notify}
                onClose={() => { setHistoryOpen(false); myShots.reload(); }}
                onRestored={() => onUpdateGame(index, game)}
              /></Suspense>
            ) : (
              <>
                <div className="modal-title-block">
                  {/* Длинное название («Clockwork Road ~A Lantern Promise…~») — мельче: крупным оно
                      занимало три строки и уводило вкладки вниз */}
                  <h2 id="modal-title" className={(() => { const n = (game.displayTitle || game.title || '').length; return n > 100 ? 'long xlong' : n > 48 ? 'long' : undefined; })()}>{game.displayTitle || game.title}</h2>
                  {/* Японское название, которое заменили английским, — мелко под ним */}
                  {game.originalTitle && <div className="modal-original-title" lang="ja">{game.originalTitle}</div>}
                  {/* Название только японское — известное латиницей, так же тихо */}
                  {!game.originalTitle && game.latinTitle && <div className="modal-original-title" lang="en">{game.latinTitle}</div>}
                </div>

                {/* Главное — одной строкой под названием: кто сделал, когда, версия и язык. Без отдельных плашек; переносится целыми
                    кусками. Подробное — во вкладке «Сведения» */}
                {(() => {
                  const info = game.textLang?.langs?.length ? game.textLang.langs : [];
                  const shown = info.length ? info : game.language ? [game.language] : [];
                  const items = [
                    // Кто-то сейчас играет (ghosts.js): тихая строка с точкой, только когда есть
                    playing > 0 && <PlayingNow key="now" n={playing} t={t} />,
                    game.developer && <span key="dev" className="modal-summary-dev">{game.developer}</span>,
                    game.releaseDate && <span key="rel">{formatReleaseDate(game.releaseDate)}</span>,
                    game.version && <span key="ver" className="modal-summary-ver">{fmtVersion(game.version)}</span>,
                    // Языки текста — одним куском: переносится целиком
                    shown.length > 0 && (
                      <span key="lang" className="lang-set">
                        {shown.map((c, i) => (
                          <span key={c} className={`modal-lang${i === 0 ? ' main' : ''}`} data-tip={info.length ? languageName(c, lang) : undefined}>{info.length ? langsLabel([c]) : c}</span>
                        ))}
                      </span>
                    ),
                    mimikinTl && <span key="mtl" className="modal-lang tl" data-tip={t.code_mimikin_tl(languageName(mimikinTl, lang))}><BrandMark size={16} />{langsLabel([mimikinTl])}</span>,
                  ].filter(Boolean);
                  return items.length ? <div className="modal-summary">{items}</div> : null;
                })()}

                {/* Действия: «Играть» (с титула), «Кадры» (ступень 2, со словом: приоритет не прячется в безымянный значок), дальше значки
                    ступени 4 — «Изменить» и «⋯». «Играть вместе» — первым пунктом «⋯» на любой ширине: одно место. Подпись значка — в
                    подсказке; на телефоне подсказок нет, там слово под значком. Ряд в обёртке: строка-подсказка телефона (HelpLine) лежит
                    поверх того, что ниже, а не вставляется в поток и не сдвигает окно. Ниже — сообщения и «Продолжить» */}
                <div className="modal-actions-wrap">
                <div className="modal-actions">
                  {/* На полке вместо «Играть» — как её вернуть: из корзины сразу или своим архивом. Галереи нет:
                      её картинки — в файлах игры */}
                  {shelf ? (owner ? (
                    <button id="modal-play-btn" className="shelf-play" disabled={busyShelf}
                      onClick={shelfFiles ? restoreShelf : () => onUploadNewVersion?.(game)}>
                      {shelfFiles ? <><IconRefresh /><span>{t.shelf_restore}</span></>
                        : <><IconUpload /><span>{t.shelf_upload}</span></>}
                    </button>
                  ) : null) : (
                    <button id="modal-play-btn" onClick={handlePlay} disabled={isPlaying} aria-busy={(isPlaying && launchOf === 'play') || undefined}>
                      <DoneMark done={launched === 'play'}><IconPlay /></DoneMark><span>{isPlaying && launchOf === 'play' ? t.launching : t.play}</span>
                    </button>
                  )}
                  {!shelf && !rgss && <button type="button" onClick={() => setGalleryOpen(true)} className="btn4 act-gallery" aria-label={t.frames_btn} data-tip={t.frames_btn}><IconImage /><span className="btn4-word act-word">{t.frames_btn}</span></button>}
                  {/* Идёт перевод — точка на «Изменить»: «Перевод игры…» теперь там */}
                  {owner && <button type="button" onClick={() => { setMoreOpen(false); setIsEditing(true); }} className="btn4 act-edit" aria-label={t.edit_btn} {...tipOf(t.edit_btn, t.feel.tip.edit)}><IconEdit /><span className="btn4-word">{t.edit_btn}</span>{tlRunning && <span className="modal-tab-dot more-dot" data-tip={t.tl_state.queued} />}</button>}
                  <div className="modal-more" ref={moreRef}>
                    <button
                      type="button"
                      className={`btn4 modal-more-btn${moreOpen ? ' open' : ''}`}
                      onClick={() => { setMoreView('main'); setMoreOpen(v => !v); }}
                      aria-haspopup="menu"
                      aria-expanded={moreOpen}
                      aria-label={t.more_actions}
                      {...tipOf(t.more_actions, owner ? t.feel.tip.more : t.feel.tip.more_user)}
                    >
                      <IconMore /><span className="btn4-word">{t.more_actions}</span>
                    </button>
                    {moreShown && <div className={`more-scrim${moreLeaving ? ' leaving' : ''}`} aria-hidden="true" onClick={() => setMoreOpen(false)} />}
                    {moreShown && (
                      <div className={`modal-more-list${moreLeaving ? ' leaving' : ''}`} role="menu" ref={moreListRef}>
                        <SheetHandle />
                        {/* В «⋯» — только то, что нужно с игрой как с файлом: сейвы, «Скачать игру», «Удалить». Всё про других людей —
                            одной строкой «Вместе…» (своя страница меню), правка файлов и места в библиотеке — в «Изменить». С полки —
                            сейвы и «Удалить»: остальному нужны файлы */}
                        {moreView === 'people' ? (
                          <>
                            <button type="button" role="menuitem" className="modal-more-item more-back" onClick={() => setMoreView('main')}><IconChevronLeft />{t.together_more}</button>
                            <div className="modal-more-sep" role="separator" />
                            {peopleItems}
                          </>
                        ) : (
                          <>
                            {peopleItems.length > 1 && (
                              <button type="button" role="menuitem" className="modal-more-item act-people" onClick={() => setMoreView('people')}>
                                <IconTogether /><span>{t.together_more}</span><span className="more-next" aria-hidden="true"><IconChevronRight /></span>
                              </button>
                            )}
                            {peopleItems.length === 1 && peopleItems}
                            {peopleItems.length > 0 && <div className="modal-more-sep" role="separator" />}
                            <button type="button" role="menuitem" className="modal-more-item" onClick={() => runMore(handleBackup)}><IconSaveDown />{t.saves_download}</button>
                            <button type="button" role="menuitem" className="modal-more-item" onClick={() => runMore(() => importRef.current.click())}><IconSaveUp />{isImporting ? t.import_wait : t.import}</button>
                            {owner && !shelf && <>
                              {/* Обычные ссылки: загрузку ведёт сам браузер (полоса, пауза, телефон). С сейвами — по умолчанию;
                                  без них — тихой строкой под ней, а не вторым таким же пунктом */}
                              <a role="menuitem" className="modal-more-item" href={`/api/games/${encodeURIComponent(game.id)}/archive${hasArchiveSaves ? '?saves=1' : ''}`} download onClick={handleArchive}>
                                <IconDownload /><span>{t.archive_dl}</span>
                                {game.size > 0 && <span className="modal-more-size">{fmtSize(game.size, t)}</span>}
                              </a>
                              {hasArchiveSaves && (
                                <a role="menuitem" className="modal-more-item modal-more-sub" href={`/api/games/${encodeURIComponent(game.id)}/archive`} download onClick={handleArchive}>
                                  <span>{t.archive_dl_plain}</span>
                                </a>
                              )}
                            </>}
                            {/* «Удалить» — последним и особняком: рядом с частыми пунктами его легко нажать по ошибке */}
                            {owner && <div className="modal-more-sep" role="separator" />}
                            {owner && <button type="button" role="menuitem" className="modal-more-item danger" onClick={() => runMore(handleDelete)}><IconTrash />{t.delete_btn}</button>}
                          </>
                        )}
                      </div>
                    )}
                  </div>
                  <input type="file" ref={importRef} accept=".zip" style={{ display: 'none' }} onChange={handleImportSelect} />
                </div>
                {/* Телефон: значки ряда без подсказок — строка под ним говорит, что делает нажатый. Включая значок музыки на обложке */}
                <HelpLine scope=".modal-actions, .modal-cover-wrapper, .modal-actions-top .theme-toggle" t={t.feel} className="modal-help" />
                </div>

                {/* Сообщения об игре — в одном месте, под «Играть» и над «Продолжить»: вопрос о сейвах видно до «Продолжить», а «Играть» и
                    вкладки не двигаются ни в одном состоянии. Свёрнуты в строки (GameNotice); порядок — по важности: не запускается, найденные
                    сейвы, источники не ответили, «Похоже, это…». Игра на полке — первой */}
                <Notices key={`notices-${game.id}`} t={t}>
                  {/* На полке: когда убрали, что осталось, где файлы. «Вернуть» — в кнопке выше, здесь — другой путь: свой архив
                      вместо старых файлов */}
                  {shelf && (
                    <Notice key={`shelf-${game.id}`} kind="shelf" t={t} icon={<IconShelf />} text={t.game_notice.shelf(timeAgo(shelf.at, lang))}>
                      <div className="meta-status shelf-note">
                        <div className="meta-status-text">
                          <b><IconShelf />{t.shelf_label}</b>
                          <span>{t.shelf_since(timeAgo(shelf.at, lang))}</span>
                          <span>{shelfFiles ? t.shelf_files(shelfDays) : t.shelf_no_files}</span>
                        </div>
                        {owner && shelfFiles && <div className="catalog-update-actions">
                          <button type="button" className="meta-status-btn btn2" disabled={busyShelf} onClick={() => onUploadNewVersion?.(game)}>{t.shelf_upload}</button>
                        </div>}
                      </div>
                    </Notice>
                  )}

                  {/* «Не запускается с 27.11» — игра уже падала на старте */}
                  {!shelf && <TroubleLine key={`trouble-${game.id}`} id={game.id} t={t} />}

                  {/* Игра на XP, VX или VX Ace просит RTP (Game.ini): без него она может не запуститься, а Mimikin его пока не даёт.
                      «Играть» не прячем — упавшая покажет свой текст. Чего у такой игры нет («Кадры», моменты, перевод), строкой не
                      объясняем: этих кнопок просто нет, выключенного или пустого на экране нет */}
                  {!shelf && rgss && game.rtp && <Notice key={`rgss-${game.id}`} kind="rgss" t={t} icon={<IconInfo />}
                    text={t.game_notice.rtp(engineName(game.engine))} />}

                  {/* Советы и картинки друзей: по строке на совет, одна на картинки; открыто само, если пришли с карточки «От друзей» */}
                  {!shelf && currentMe()?.shared && <FriendMailNotices key={`fm-${game.id}`} game={game} t={t} started={hasPath} autoOpen={initial === 'friendmail'} />}

                  {/* Сейвы в папке игры или от прошлой копии: спрашиваем, берём только по ответу */}
                  {!shelf && <FoundSaves key={`found-${game.id}`} game={game} t={t} lang={lang} notify={notify} onTaken={() => myShots.reload()} />}


                  {/* Если метаданные не полные — видно, почему и что будет дальше. Раньше это было не узнать: пометки «не найдено»
                      жили в Redis и никуда не выводились. В строке — суть и «Искать сейчас»; список найденного, подсказка и «Как искали»
                      с «Найти похожие» — в «Подробнее» */}
                  {owner && (() => {
                    const info = describeMeta(game.meta, t, lang);
                    if (!info) return null;
                    const busy = info.searching || searchQueued;
                    const parts = metaParts(game);
                    const noLink = parts.some(([key, ok]) => key === 'link' && !ok);
                    return (
                      <Notice key={`meta-${game.id}`} kind="meta" t={t} autoOpen={busy} icon={<IconSearch />} text={busy ? t.meta_line_new : info.text}
                        action={!busy && <button type="button" className="btn2" onClick={handleRescrape}>{t.meta_search_again}</button>}>
                        <div className={`meta-status ${game.meta.status}`}>
                          <div className="meta-status-text">
                            <b>{busy ? t.meta_line_new : info.text}</b>
                            {/* Ищется сейчас — шаги по сайтам вживую; ждёт — какая по счёту */}
                            {busy && <LookupLive key={game.id} id={game.id} t={t} />}
                            {/* Что нашлось и чего нет — по пунктам */}
                            {!busy && (
                              <ul className="meta-parts">
                                {parts.map(([key, ok]) => (
                                  <li key={key} className={ok ? 'ok' : 'no'}>{ok ? <IconCheck /> : <IconClose />}{t.meta_part[key]}</li>
                                ))}
                              </ul>
                            )}
                            {!busy && info.details && <span>{info.details}</span>}
                            {/* Что сделать: без ссылки поиск гадает по названию — ссылка или код RJ его направят */}
                            {!busy && <span className="meta-status-hint">{noLink ? t.meta_fix_link : t.meta_fix_other}</span>}
                          </div>
                          {!busy && (
                            <button type="button" className="meta-status-btn btn2" onClick={handleRescrape}>{t.meta_search_now}</button>
                          )}
                          {/* Как искали в прошлый раз и похожие игры на других сайтах — выбрать одним нажатием */}
                          {!busy && <LookupHelp game={game} t={t} lang={lang} onPick={pickLink} />}
                        </div>
                      </Notice>
                    );
                  })()}

                  {/* Загружена как новая, а похоже, это игра с полки: то же название (utils/audit.js).
                      Спросить, перенести ли сюда её сейвы, моменты и время — вид как у «Похоже, это …» по файлам */}
                  {game.shelfMatch && (
                    <Notice key={`match-${game.id}`} kind="match" t={t} icon={<IconSimilar />} text={t.shelf_match_title(game.shelfMatch.title)}
                      action={<button type="button" className="btn2" disabled={matchBusy === game.id} onClick={() => answerMatch(true)}>{t.shelf_match_yes}</button>}>
                      <div className="meta-status file-guess shelf-match">
                        <div className="meta-status-text">
                          <b>{t.shelf_match_title(game.shelfMatch.title)}</b>
                          <span>{t.shelf_match_text(game.shelfMatch.why.map((w) => t.shelf_match_why[w]).filter(Boolean).join(', '), formatPlaytime(game.shelfMatch.playtime, t))}</span>
                        </div>
                        <div className="catalog-update-actions">
                          <button type="button" className="meta-status-btn btn2" disabled={matchBusy === game.id} onClick={() => answerMatch(true)}>{t.shelf_match_yes}</button>
                          <button type="button" className="meta-status-btn btn3 subtle" disabled={matchBusy === game.id} onClick={() => answerMatch(false)}>{t.shelf_match_no}</button>
                        </div>
                      </div>
                    </Notice>
                  )}


                </Notices>

                {/* «Продолжить: <место>» — с последнего места; «Другое место…» — вкладка «Моменты». Нечего продолжать — строки нет */}
                {!shelf && !rgss && <ContinueFrom key={`from-${game.id}`} game={game} t={t} lang={lang} shots={myShots} busy={isPlaying} launchOf={isPlaying ? launchOf : ''} launched={launched} onContinue={continueLast} onOther={() => { tapped.current = true; setOther((n) => n + 1); setTab('shots'); }} />}

            {/* Оценка и статус — сразу, одной строкой после «Продолжить»: ради них окно и открывают. Остальное своё (сколько наиграно, где
                остановился, подборки, заметка) свёрнуто в «Моя игра» в конце строки и раскрывается на месте. Tab идёт сверху вниз */}
            <div className="mine-quick">
              {/* Оценка: на карточке звёзды 16px, пальцем в них не попасть */}
              <div className="modal-rating" role="group" aria-label={t.rating_label} onMouseLeave={() => setHoverStar(0)}>
                {[1, 2, 3, 4, 5].map(n => (
                  <button
                    key={n}
                    type="button"
                    className={`rating-star ${n <= (hoverStar || game.rating || 0) ? 'active' : ''}`}
                    aria-label={t.rate_star(n)}
                    aria-pressed={game.rating === n}
                    onMouseEnter={() => setHoverStar(n)}
                    onClick={(e) => { flashStars(e.currentTarget.parentElement, '.rating-star', game.rating || 0, n); rate(n); }}
                  >
                    {/* Пустая — контур, своя — заливка (как на карточках): пять залитых тусклых читались как «5 из 5» */}
                    {n <= (hoverStar || game.rating || 0) ? <IconStarSolid /> : <IconStarLine />}
                  </button>
                ))}
              </div>
              {/* Статус, вписанный руками, — подсвечен; найденный сам («Играю», gameStatus.js) — пунктиром: нажатие закрепляет его руками */}
              <div className="status-row" role="group" aria-label={t.fact_status}>
                {['playing', 'done', 'dropped', 'wish'].map(key => (
                  <button
                    key={key}
                    type="button"
                    className={`chip ${game.status === key ? 'active' : ''}${!game.status && autoStatus(game) === key ? ' auto' : ''}`}
                    aria-pressed={game.status === key}
                    data-tip={!game.status && autoStatus(game) === key ? t.status_auto_hint : undefined}
                    onClick={(e) => { if (game.status !== key) flash([e.currentTarget]); onPatch(game.id, { status: game.status === key ? '' : key }); }}
                  >
                    {t[`status_${key}`]}
                  </button>
                ))}
              </div>
              <button type="button" className="mine-fold" aria-expanded={mineOpen} aria-controls="modal-mine" onClick={() => setMineOpenFor(mineOpen ? null : game.id)}>
                <span className="mine-fold-facts">
                  <span className="mine-fold-lead"><span className="mine-fold-title">{t.mine_title}</span>{mineFacts[0]}</span>
                  {mineFacts.slice(1)}
                </span>
                <span className="mine-fold-caret" aria-hidden="true"><IconChevronDown /></span>
              </button>
            </div>

            {/* Свёрнутое своё: когда играл, где остановился, сколько наиграно и осталось, подборки, заметка */}
            <Reveal open={mineShown} className="modal-mine-reveal" eager>
            <section className="modal-mine" id="modal-mine" aria-labelledby="modal-mine-title">
              <h3 className="modal-side-title" id="modal-mine-title">{t.mine_title}</h3>
              <div className="modal-facts">
                {/* Когда играл и где остановился говорит строка «Продолжить»; без сейвов её нет — тогда это здесь */}
                {!continues && game.lastPlayed > 0 && (
                  <div className="modal-fact modal-progress"><span className="modal-fact-label">{t.last_played}</span><span className="modal-fact-value">{timeAgo(game.lastPlayed, lang)}</span></div>
                )}
                {/* Где остановился — по последнему сейву */}
                {!continues && placeOf(game, lang) && (
                  <div className="modal-fact modal-progress" data-tip={t.where_title}><span className="modal-fact-label">{plain(t.where_label)}</span><span className="modal-fact-value">{placeOf(game, lang)}</span></div>
                )}
                {/* Состояние героини из последнего сейва: числа, что менялись, с названиями из самой игры */}
                {heroine.length > 0 && (
                  <div className="modal-fact modal-progress" data-tip={t.heroine_title}><span className="modal-fact-label">{plain(t.heroine_label)}</span><span className="modal-fact-value"><StatLine list={heroine} lang={lang} /></span></div>
                )}
                {formatPlaytime(game.playtime, t) && (
                  <div className="modal-fact modal-progress">
                    <span className="modal-fact-label">{plain(t.playtime)}</span>
                    <span className="modal-fact-value">
                      <MetaLine parts={[
                        formatPlaytime(game.playtime, t),
                        game.progress?.level != null && <span className="meta-nb">{t.where_level(game.progress.level)}</span>,
                        game.progress?.gold != null && <span className="meta-nb"><span className="meta-label">{t.progress_gold}</span> {game.progress.gold.toLocaleString(lang === 'en' ? 'en-US' : lang === 'de' ? 'de-DE' : 'ru-RU')}</span>,
                      ]} />
                    </span>
                  </div>
                )}
              </div>
              {/* Подборки и заметка — одним рядом «+ В подборку» «+ Заметка» */}
              <div className="mine-adds">
                <GameLists game={game} all={lists} t={t} onPatch={onPatch} onOpen={onListOpen} />
                <GameNotes key={`notes-${game.id}`} game={game} t={t} onPatch={onPatch} />
              </div>
            </section>
            </Reveal>

            {/* Друзья в этой игре: строка сразу под «Моя игра», тот же порядок и та же раскладка (game.css) */}
            {!shelf && <FriendsHere key={`friends-${game.id}`} t={t} id={game.id} data={friends} always={mineAlways} />}

                {/* Вкладки: окно влезает в экран, а не тянется лентой из сведений, кадров, тегов и перевода
                    одного веса. Уведомления выше — то, на что надо ответить, — видны на любой вкладке. Справа в ряду — «Без спойлеров»,
                    на вкладках, где он что-то прячет; на телефоне — строкой под рядом (game.css) */}
                <div className="modal-tabs-bar">
                <div className="modal-tabs" role="tablist" aria-label={t.modal_tabs} ref={tabsRef} onKeyDown={onTabsKey}>
                  {tabs.map((key) => {
                    const btn = (
                      <button key={key} type="button" role="tab" id={`tab-${key}`} aria-selected={tab === key} aria-controls={tab === key ? 'modal-tab-panel' : undefined}
                        tabIndex={tab === key ? 0 : -1} className={`modal-tab${tab === key ? ' active' : ''}`} onClick={() => { tapped.current = key !== tab; setTab(key); }} data-tip={t.modal_tab[key]} data-tip-clipped="">
                        {t.modal_tab[key]}
                        {key === 'shots' && shotsCount > 0 && <span className="modal-tab-count">{shotsCount}</span>}
                        {/* Перевод идёт — видно с любой вкладки */}
                        {key === 'translate' && tlRunning && <span className="modal-tab-dot" data-tip={t.tl_state.queued} />}
                      </button>
                    );
                    // Люди ещё не пришли: невидимая пустышка шириной в будущую вкладку «Кто есть кто» (peopleWait)
                    if (key === 'overview' && peopleWait) return <Fragment key={key}>{btn}<span className="modal-tab modal-tab-hold" aria-hidden="true">{t.modal_tab.people}</span></Fragment>;
                    // Временная вкладка закрывается крестиком рядом с ней (кнопка в кнопке недопустима)
                    return key === 'translate' ? (
                      <span key={key} className="modal-tab-temp">
                        {btn}
                        <button type="button" className="modal-tab-close" aria-label={t.translate_close} data-tip={t.translate_close} onClick={closeTranslate}><IconClose /></button>
                      </span>
                    ) : btn;
                  })}
                  <span className="tabs-ink" aria-hidden="true" />
                </div>
                {/* Записка первого раза — при включённом: её текст описывает именно это состояние; на телефоне не ложится на лица (Coach) */}
                {(tab === 'people' || tab === 'guides') && (
                  <label className="set-toggle tabs-nospoil" data-coach={spoilLock ? 'nospoil' : undefined}>
                    <span className="set-label">{t.scene_list.nospoil}</span>
                    <input type="checkbox" role="switch" checked={spoilLock} onChange={(e) => setSpoil(e.target.checked)} />
                  </label>
                )}
                </div>

                <div className="modal-tab-panel" ref={panelRef} role="tabpanel" id="modal-tab-panel" aria-labelledby={`tab-${tab}`}>
                  {/* Название вкладки уже стоит в ряду над ней — крупным заголовком оно не повторяется; читалкам остаётся как заголовок раздела.
                      «Обзор» (у него свои разделы) и «Перевод» (полоса со своим названием) без заголовка */}
                  {tab !== 'overview' && tab !== 'translate' && <h3 className="modal-section-label sr-only">{t.modal_tab[tab]}</h3>}
                  {tab === 'overview' && (
                    <>
                    {/* Длинное описание — свёрнуто до четырёх строк: оно уводило кадры за край окна. Под ним — «О чём игра» и перевод
                        описания с «Оригиналом» (GameAbout) */}
                    <GameAbout game={game} t={t} lang={lang} owner={owner} showToast={showToast} about={about} />

                    <GameSeries key={`series-${game.id}`} game={game} series={series} owner={owner} adding={seriesAddFor === game.id} setAdding={(on) => setSeriesAddFor(on ? game.id : null)} t={t} onOpen={onOpenGame} onChange={onSeries} />

                    {/* Игра на XP, VX или VX Ace: кадры магазина остаются (они не из файлов игры), а входа в галерею нет.
                        Своих CG у неё сервер не найдёт (ищет img/ движка MV/MZ), так что и «Из игры» не встанет */}
                    <GameCardPics key={`pics-${game.id}`} game={game} t={t} shots={shots} landed={landed} hold={hold} onShot={setLightbox} onBad={markBad} onGallery={(f) => { setGalleryAt(f?.file ? f : null); setGalleryOpen(true); }} />

                    <div className="modal-section-label">{t.fact_tags}</div>
                    <div className="modal-tags">
                      {game.tags && game.tags.length > 0 ? (
                        <>
                          {(() => {
                            const one = (tag) => {
                            // Тег уже в списке «Не показывать» (сам или под другим именем: «horror» при записи «хоррор»)
                            const off = hid.of[plainTag(tag)];
                            return (
                            // Тег — кнопка, а не текст: клик уводит в библиотеку, отфильтрованную
                            // по нему. Раньше «а что ещё есть такого же» приходилось искать руками
                            // в выпадающем списке, хотя ответ был прямо перед глазами.
                            <button
                              key={tag}
                              type="button"
                              className={`tag tag-link${favTags.includes(tag) ? ' tag-fav' : ''}${off ? ' tag-off' : ''}${hidePick ? ' tag-pick' : ''}`}
                              onClick={() => (hidePick ? toggleHidden(tag, off) : onTagClick?.(tag))}
                              aria-pressed={hidePick ? !!off : undefined}
                              data-tip={hidePick ? (off ? t.hidden_remove(off) : t.hidden_pick) : t.tag_filter_by(tag)}
                            >
                              {off ? <IconBan /> : favTags.includes(tag) && <IconHeart />}{tag}
                            </button>
                            );
                            };
                            return (
                              <>
                                {orderedTags.slice(0, TAGS_SHOWN).map(one)}
                                {/* Остальные теги — отдельной полосой под первыми: раскрываются высотой, а не прыжком */}
                                {orderedTags.length > TAGS_SHOWN && (
                                  <Reveal open={showAllTags || hidePick} className="modal-tags-rest">
                                    <div className="modal-tags-more">{orderedTags.slice(TAGS_SHOWN).map(one)}</div>
                                  </Reveal>
                                )}
                              </>
                            );
                          })()}
                          {game.tags.length > TAGS_SHOWN && !hidePick && (
                            <button type="button" className="tag tag-more" onClick={() => setShowAllTags(v => !v)}>
                              {showAllTags ? t.tags_less : t.tags_more(game.tags.length - TAGS_SHOWN)}
                            </button>
                          )}
                          <button type="button" className={`tag tag-more tag-hide-pick${hidePick ? ' on' : ''}`} aria-pressed={hidePick} onClick={() => setHidePick((v) => !v)}>
                            <IconEyeOff />{hidePick ? t.hidden_pick_done : t.hidden_pick}
                          </button>
                          {hidePick && <p className="tag-hide-hint">{t.hidden_pick_hint}</p>}
                        </>
                      ) : (
                        <span className="tag" style={{ opacity: 0.5, borderColor: 'transparent' }}>{t.no_tags}</span>
                      )}
                    </div>
                    {landed && !shelf && !rgss && <GameInside key={`inside-${game.id}`} game={game} t={t} onPick={(tag) => { setGalleryTag(tag); setGalleryOpen(true); }} />}
                    {/* Сведения — в конце «Обзора», а не своей вкладкой: их открывают редко, а вкладка шла седьмой. Сеткой «подпись над
                        значением», как «Dateiinfo» в RomM; поле без значения не показывается */}
                    <section className="modal-facts-sec" aria-labelledby="modal-facts-title">
                    <h3 className="modal-section-label" id="modal-facts-title">{t.modal_tab.info}</h3>
                    <div className="info-grid">
                      {[
                        // Разработчик: нажатие ищет его игры в библиотеке (поиск знает студии)
                        [t.meta_dev, game.developer && onCreator
                          ? <button type="button" className="meta-value author-link creator-link" data-tip={t.creator_hint} onClick={() => onCreator(game.developer)}>{game.developer}</button>
                          : <span className="meta-value">{game.developer || t.meta_unknown}</span>],
                        // Выпуск, версия и язык уже стоят в шапке окна — здесь их не повторяем. Язык остаётся, только когда
                        // говорит больше шапки: «переведена с японского»
                        !game.language && game.textLang?.original && !game.textLang.langs?.includes(game.textLang.original)
                          && [t.meta_lang, <span className="meta-value">{languageLine(game, t, lang)}</span>],
                        // Тот же вид, что в меню «⋯»: единицы и запятая — по языку (formatUnits.js)
                        [t.meta_size, <span className="meta-value">{game.size ? fmtSize(game.size, t) : t.meta_unknown}</span>],
                        [t.meta_added, <span className="meta-value">{formatDate(game.addedAt)}</span>],
                      ].filter(Boolean).map(([label, value]) => (
                        <div key={label} className="meta-item">
                          {/* Подписи в локалях — с двоеточием («Разработчик:»); над значением оно лишнее */}
                          <span className="meta-label">{plain(label)}</span>
                          {value}
                        </div>
                      ))}
                    </div>
                    </section>

                    {/* Источники — строками: сайт, что он дал (оценка, число картинок). Непривязанные не перечисляем: действия у такой строки нет.
                        Раньше стояли в левой колонке под «Моей игрой» */}
                    {sources.some((x) => x.url) && <section className="modal-src" aria-labelledby="modal-src-title">
                      <h3 className="modal-section-label" id="modal-src-title">{t.src_title}</h3>
                      {sources.filter((x) => x.url).map((x) => (
                        <Fragment key={x.key}>
                          <a className="src-row" href={x.url} target="_blank" rel="noopener noreferrer" data-tip={[x.info, x.hint].filter(Boolean).join('\n') || x.url}>
                            <SrcMark name={x.name} plain={!x.icon} />
                            <span className="src-row-name">{x.name}</span>
                            {x.info && <span className="src-row-info">{x.info}</span>}
                          </a>
                        </Fragment>
                      ))}
                    </section>}

                    {/* Файлы игры — только владельцу и не на полке (там их нет); раньше отдельная вкладка */}
                    {!shelf && owner && (
                      <section className="modal-files" aria-labelledby="modal-files-title">
                        <h3 className="modal-section-label" id="modal-files-title">{t.modal_tab.files}</h3>
                        <GameFiles key={`files-${game.id}`} game={game} t={t} />
                      </section>
                    )}
                    </>
                  )}
                  {tab === 'people' && (
                    <PeoplePanel key={`people-${game.id}`} game={game} t={t} people={people} owner={owner} showToast={showToast} onGallery={(w) => { setGalleryWho(w); setGalleryOpen(true); }}
                      picked={who.pid} onPick={(pid) => setWhoOf({ id: game.id, pid, page: '' })} page={who.page} onPage={(pid) => setWhoOf({ id: game.id, pid: pid || who.pid, page: pid })}
                      moments={myShots.items} onMoment={shelf ? null : (m) => playFrom({ mark: m.id })} />
                  )}
                  {tab === 'path' && <PathPanel key={`path-${game.id}`} game={game} t={t} lang={lang} shots={myShots} shared={!!currentMe()?.shared && !shelf} onPlay={shelf ? null : playFrom} onStatus={shelf ? null : (status) => onPatch(game.id, { status })} />}
                  {tab === 'shots' && (
                    <ShotsPanel key={`shots-${game.id}-${other}`} start={!other && initial === 'saves' ? 'saves' : null} game={game} t={t} lang={lang} shots={myShots} notify={notify} onPlay={shelf ? null : playFrom} onHistory={() => setHistoryOpen(true)}
                      onSend={shelf || !currentMe()?.shared ? undefined : (m) => setSend({ mode: 'picture', pic: { kind: 'mark', ref: m.id, src: `/api/marks/${encodeURIComponent(game.id)}/${encodeURIComponent(m.id)}/${m.full ? 'shot' : 'thumb'}` } })}
                      onCover={owner ? (coverPath) => onUpdateGame(index, { ...game, cover: coverPath }) : undefined} />
                  )}
                  {tab === 'guides' && <GuidesPanel key={`guides-${game.id}`} game={game} t={t} lang={lang} onPerson={peopleOn ? (pid) => openPerson(pid) : null}
                    tools={owner && <AiTools game={game} t={t} lang={lang} about={about} people={people} peopleOn={peopleOn} showToast={showToast} />} />}
                  {/* Перевод игры: язык, ход, готовый файл перевода (TranslateBar.jsx). Скрыт, а не убран, на других вкладках:
                      иначе полоса теряла бы своё («Всё равно перевести», проверку), а ход перевода — на точке ярлыка.
                      key — своя полоса у каждой игры: «Всё равно перевести» не переносится на следующую */}
                  <div hidden={tab !== 'translate'}>
                    {landed && !shelf && owner && <TranslateBar key={game.id} game={game} t={t} lang={lang} notify={notify} known={knownLang}
                      onLang={(l) => setMimikin((p) => ((p.id === game.id ? p.lang : null) === l ? p : { id: game.id, lang: l }))}
                      onRunning={(on) => setTlRun((p) => ((p.id === game.id && p.on) === on ? p : { id: game.id, on }))} />}
                  </div>
                </div>

              </>
            )}
          </div>
          </div>
        </div>
        )}
      </div>

      {/* Просмотрщик рисуем прямо в body: у окна игры есть backdrop-filter, а он
          становится точкой отсчёта для position: fixed внутри — картинка выросла бы
          не во весь экран, а в рамку окна за вычетом его отступов */}
      {/* persons и onPerson — ссылка «Её страница» у ряда «Кто в сцене»: галерея закрывается, вкладка открывается на этом человеке со страницей */}
      {galleryOpen && <Suspense fallback={null}><GameGallery game={game} t={t} initialTag={galleryTag} initialWho={galleryWho} initialFile={galleryAt?.file || ''} initialAlbum={galleryAt?.album || ''} direct={!!galleryAt?.file}
        persons={persons} onPerson={persons ? (pid) => { closeGallery(); openPerson(pid, true); } : null} onClose={closeGallery}
        onSendFrame={shelf || !currentMe()?.shared ? undefined : (file) => setSend({ mode: 'picture', pic: { kind: 'frame', ref: file, src: galleryUrl(game.id, 'thumb', file) } })} /></Suspense>}
      {/* После галереи: окно «Отправить» должно лежать над ней */}
      {send && <FriendSend key={send.mode} game={game} mode={send.mode} pic={send.pic} t={t} onClose={() => setSend(null)} />}

      {/* Кадры из магазина — в том же просмотре, что и в «Найти» и «Кадрах» (PicViewer): чёрный фон, жесты, кнопки по бокам */}
      {lightbox !== null && game.screens?.length > 0 && (
        <PicViewer pics={game.screens.map((s) => getMediaUrl(s))} at={lightbox} title={game.displayTitle || game.title} t={t} onClose={() => setLightbox(null)} />
      )}
    </div>
  );
};

export default GameModal;
