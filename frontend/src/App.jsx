import { useCallback, useState, useEffect, useLayoutEffect, useMemo, useRef, lazy, Suspense } from 'react'
import { flushSync } from 'react-dom'
import { socket } from './socket'
import Header from './components/Header'
import BrandMark from './components/BrandMark'
import { findGames, nameRank, nearGames, prepare } from './libSearch'
import { JdDownloads } from './components/JdProgress'
import Toolbar from './components/Toolbar'
import GameCard from './components/GameCard'
import { laterView } from './laterView'
import { FrameWait } from './components/ChunkWait'
import { early, forgetEarly } from './early'
// Большие окна — своими кусками, но догружаются сразу после Главной: к первому нажатию код уже здесь (laterView.jsx)
const GameModal = laterView(() => import('./components/GameModal'))
// Редкие окна — отдельными кусками: грузятся при первом открытии, а не вместе со страницей
const LoginModal = lazy(() => import('./components/LoginModal'))
import Toast from './components/Toast'
import { showToastNow, hideToastNow as hideToast } from './components/toastStore'
import ConfirmHost from './components/ConfirmDialog'
import Tip from './components/Tip'
import Coach from './components/Coach'
import { confirmDialog } from './confirm'
import { errorText, httpError } from './apiError'
import { getCoverUrl } from './coverUrl'
import { fmtSize } from './formatUnits'
import { useLibraryLook, listCols, listTemplate } from './libraryLook'
import { groupGames, pageOfGroups } from './libraryGroups'
import { detectSeries } from './gameSeries'
import { ListHead, LookSwitch } from './components/LibraryLook'
import LibraryLetters from './components/LibraryLetters'
import LibrarySelect from './components/LibrarySelect'
import { useLibrarySelect } from './librarySelect'
import { choose, leave, loadPick, NO_FILTERS, savePick, swapPick, visit } from './libraryPick'
import { useLibraryPlace } from './libraryPlace'
import { showCard, useLibraryKeys } from './libraryKeys'
import LibraryMast from './components/LibraryMast'
import ViewLayer from './components/ViewLayer'
import { useLibraryWords } from './libraryWords'
import { WordsGo, WordsLine } from './components/LibraryWords'
import { loadLocale, locale, savedLang } from './locales'
import ContinueCard from './components/ContinueCard';
import { RecentShelf } from './components/RecentPlayed';
import PickScene from './components/PickScene';
import { loadFavoriteTags } from './favoriteTags';
import { hiddenTagOf, loadHidden, useHidden } from './hiddenTags';
import { findStartTab } from './findData';
import { loadKnownLangs } from './knownLangs';
const LibraryModal = lazy(() => import('./components/LibraryModal'));
const SettingsModal = lazy(() => import('./components/SettingsModal'));
const ShortcutsHelp = lazy(() => import('./components/ShortcutsHelp'));
// Отдельным куском вместе с пакетом QR-кода: окно открывают редко, основной бандл не растёт
const PhoneLink = lazy(() => import('./components/PhoneLink'));
const TogetherHub = lazy(() => import('./components/TogetherHub'));
const LookupQueue = lazy(() => import('./components/LookupQueue'));
const GameFrame = laterView(() => import('./components/GameFrame'), FrameWait);
import { HandoffAway, HandoffBar } from './components/HandoffBar';
import MimicLoader from './components/MimicLoader';
import { useDelayedShow } from './useDelayedShow';
const loadPicker = () => import('./components/PlayPicker');
// Порядок столбца «Статус» в списке — как в статистике (StatsPanel)
const STATUS_ORDER = ['playing', 'done', 'dropped', 'wish', 'new'];
// Версии — как текст с числами: «1.10» новее «1.9». Точное сравнение (api/src/utils/version.js) живёт на сервере, а для порядка строк хватает этого
const VERSIONS = new Intl.Collator('en', { numeric: true });
const PlayPicker = lazy(loadPicker);
// Окно «Галерея» — свой кусок кода; его просим, как только открыли меню (onMenuOpen), чтобы пункт открывался без ожидания сети
const loadLibraryGallery = () => import('./components/LibraryGallery');
const LibraryGallery = lazy(loadLibraryGallery);
import { launchGame, withIntro, cancelLaunch, launchSignal, enterGameFullscreen, leaveGameFullscreen, takeOverGame } from './launchGame';
import LaunchIntro from './components/LaunchIntro';
import { flightFrom } from './windowFly';
import { GAME_CLOSED, latestOf, launchPoint, loadResume } from './resumePoint';
import { hideOnLeave } from './coversHidden';
import { onTwoFingerTap } from './twoFinger';
import { mood } from './mimicMood';
import { hundredth } from './milestones';
import { closeOver, layersOpen } from './layers';
import { IconStats, IconUpload, IconSettings, IconTogether, IconLock } from './components/icons';
import LockScreen from './components/LockScreen';
import { applyFavicon, lockNow, tabTitle, usePrivacyGuard } from './privacy';
const TogetherView = laterView(() => import('./components/TogetherView'));
import { TogetherInvite } from './components/TogetherInvite';
import InviteBar from './components/InviteBar';
const InviteSheet = laterView(() => import('./components/InviteSheet'));
import { useHereDriver, useHereNow } from './hereNow';
import { answerInvite, useAttachInvites, useInvites } from './invites';
import { attachFriendMail } from './friendMail';
import { setGhosts } from './ghosts';
import { primeGuestVideo, useTogetherInvite, cleanCode } from './together';
import { useHandoffNow } from './handoff';
import { pollJobs } from './jdJobs';
const JdLinkPanel = laterView(() => import('./components/JdLinkPanel'));
import { effectiveStatus, playedForReal, shownStatus } from './gameStatus';
import StatusChips from './components/StatusChips';
import ListBar from './components/ListBar';
const loadCatalog = () => import('./components/Catalog');
const Catalog = lazy(loadCatalog);
import { languageKey } from './formatLanguage';
import CheckStrip from './components/CheckStrip';
import DeployWait from './components/DeployWait';
import Shelves from './components/Shelves';
import LineShelf from './components/LineShelf';
import Welcome from './components/Welcome';
import StateView from './components/StateView';
import { checkSummary } from './checkSummary';
import { currentMe, isOwner, loadMe, forgetPreferences, personChanged, signOut, closedBySignOut } from './me';
import { ghostKey, announceOthers } from './others';
import { useFadeOnChange } from './tabInk';
import { reducedMotion } from './motion';
import { SETTINGS_EVENT } from './rigLibs';

// Закладка «В Mimikin» открывает библиотеку с #jd=<адрес страницы файла>. Адрес забираем сразу и стираем из строки браузера:
// иначе он остался бы в записи истории, и «назад» из окна подтверждения возвращал бы его снова
function takeJdLink() {
  const m = /^#jd=(.+)$/.exec(window.location.hash);
  if (!m) return '';
  window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}`);
  try {
    const url = decodeURIComponent(m[1]);
    return /^https?:\/\/\S{1,2000}$/i.test(url) ? url : '';
  } catch { return ''; }
}
// Вместе со словарём рубрик картинок (picCats.js): в главном куске он не нужен
const TagPanel = lazy(() => Promise.all([import('./components/PictureTags'), import('./picCats')]).then(([{ TagPanel: Panel }, { PIC_CATS }]) => ({ default: (props) => <Panel {...props} cats={PIC_CATS} /> })));
const TagPicked = lazy(() => import('./components/PictureTags').then((m) => ({ default: m.TagPicked })));
const firstJdLink = takeJdLink();

function App() {
  const [games, setGames] = useState([]);
  const [loading, setLoading] = useState(true);
  // Мимик, если показался, стоит не меньше 400 мс: список за 260 мс не должен оставлять вспышку
  const { busy: loadingShown } = useDelayedShow(loading);
  // Список игр не пришёл (сервер ответил ошибкой или не ответил): без этого пустой список выглядел как «библиотека пока пустая»
  const [gamesError, setGamesError] = useState(false);
  const [lang, setLang] = useState(savedLang);
  // Сменить язык: сначала догрузить его тексты, потом переключить — без мигания полупереведённого экрана
  const changeLang = (next) => { loadLocale(next).then(() => setLang(next)).catch(() => {}); };
  // Скрытие обложек: помним выбор между заходами, как и язык
  const [blurCovers, setBlurCovers] = useState(() => localStorage.getItem('rpg_blur') === '1');
  // Окно «Статистика и ревизия»: null — закрыто, иначе открытая вкладка
  const [libraryTab, setLibraryTab] = useState(null);
  // «Настройки»: null — закрыты, иначе вкладка, с которой открыть
  const [settingsTab, setSettingsTab] = useState(null);
  // Настройки открыли из окна поверх библиотеки (галерея: «Загрузить свой» у модели без проигрывателя, rigLibs.js) — встают поверх
  // него, а закрылись — человек снова там, где был. Помним ключ, с которым открыли: из меню окно откроется с другим и встанет как обычно
  const [settingsAbove, setSettingsAbove] = useState('');
  useEffect(() => {
    const open = (e) => { const key = String(e.detail || 'list'); setSettingsAbove(key); setSettingsTab(key); };
    window.addEventListener(SETTINGS_EVENT, open);
    return () => window.removeEventListener(SETTINGS_EVENT, open);
  }, []);
  // Место в шапке для глаза и «Добавить игру» (Header → Toolbar)
  const [headerTools, setHeaderTools] = useState(null);
  // Место поля поиска в шапке (Header, .header-search): страницы кладут туда поле порталом, владелец — тот, кого назвал view
  const [headerSearch, setHeaderSearch] = useState(null);
  // Библиотека на компьютере: куда Toolbar кладёт «Своими словами / Фильтры / Порядок» (в ряд над играми), форму слов и чипы выбранного
  const [barTools, setBarTools] = useState(null);
  const [chipsHost, setChipsHost] = useState(null);
  // Быстро скрыть: клавиша H где угодно, кроме полей ввода, и поверх окон тоже — обложки размываются,
  // вкладка браузера подписана нейтрально. Ещё раз H — вернуть. Внутри игры в рамке клавиши у игры
  // Пока открыта игра, H — её «Скрыть» (GameFrame передаёт ей). Над игрой её галерея («Её сцены») — H размывает галерею, как в окне
  useEffect(() => {
    const onKey = (e) => {
      if (e.code !== 'KeyH' || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      if (e.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      const frame = document.querySelector('.game-frame');
      if (frame && !frame.querySelector('.gallery')) return;
      e.preventDefault();
      setBlurCovers((v) => !v);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  // На телефоне H нет: тихое касание двумя пальцами где угодно, и на пустом месте под короткой страницей, — то же, что H; ещё одно — вернуть. Щипок — масштаб, не это (twoFinger.js).
  // Сама игра — в рамке (iframe), её касания не доходят до этой страницы: там тот же жест ловит rpg-fixes.js (setupTwoFingers) и
  // прячет игру сам. Здесь — только галерея над игрой («Её сцены»): она в рамке, но страница библиотеки — жест её, как в окне
  useEffect(() => onTwoFingerTap(document, (target) => {
    // Панель «Играть вместе» и плашки над игрой — тоже в рамке, но прячут они саму игру (GameFrame)
    if (target?.closest?.('.frame-layer')) { window.dispatchEvent(new Event('rpg-hide')); return true; }
    const frame = document.querySelector('.game-frame');
    if (frame && !frame.contains(target)) return false;
    setBlurCovers((v) => !v);
    return true;
  }), []);
  // «Прятать, когда ухожу со страницы» (Настройки → Замок и маскировка): вкладку свернули — всё скрыто, как от H. Обратно само не
  // открывается: показать — H или нажатие, как и после H
  useEffect(() => {
    const onHide = () => { if (document.hidden && hideOnLeave()) setBlurCovers(true); };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, []);
  // Игру скрыли (H в игре, GameFrame → rpg-quiet): вкладка подписана нейтрально, обложки размыты — на случай,
  // если игру закроют, не вернув. Вернули игру — как было до этого
  const blurRef = useRef(blurCovers);
  useEffect(() => { blurRef.current = blurCovers; }, [blurCovers]);
  // Обложки скрыты (H, кнопка-глаз, «Прятать, когда ухожу со страницы») — мимик в шапке закрывает глаза сразу
  useEffect(() => { mood.covers(blurCovers); }, [blurCovers]);
  const quietBefore = useRef(null);
  useEffect(() => {
    const onQuiet = (e) => {
      if (e.detail === null) { quietBefore.current = null; return; }
      if (e.detail) {
        if (quietBefore.current === null) quietBefore.current = blurRef.current;
        setBlurCovers(true);
      } else if (quietBefore.current !== null) {
        setBlurCovers(quietBefore.current);
        quietBefore.current = null;
      }
    };
    window.addEventListener('rpg-quiet', onQuiet);
    return () => window.removeEventListener('rpg-quiet', onQuiet);
  }, []);
  // «?» — окно со всеми клавишами. Когда поверх ничего не открыто и курсор не в поле ввода
  const [keysOpen, setKeysOpen] = useState(false);
  const [phoneOpen, setPhoneOpen] = useState(false);
  // «Играть вместе», гость (TogetherView): { code } | { room } | { own: игра }. Приглашение — внизу экрана (TogetherInvite),
  // «Присоединиться по коду» — в окне «Вместе» (TogetherHub, меню человека). Ссылка «?join=КОД» открывает вход по коду сразу после входа в библиотеку
  const [joining, setJoining] = useState(null);
  const [hubOpen, setHubOpen] = useState(false);
  const [invite, dropInvite] = useTogetherInvite();
  const joinParamRef = useRef(cleanCode(new URLSearchParams(window.location.search).get('join')));
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== '?' || e.ctrlKey || e.metaKey || e.altKey || layersOpen()) return;
      if (e.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      e.preventDefault();
      setKeysOpen(true);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  const [pickerOpen, setPickerOpen] = useState(false);
  // «Галерея» (LibraryGallery, вкладка шапки): { tab, q, like, query, n } — вкладка и с чем её открыли (q, like — поиск картинок:
  // тег или «Похожие» из кадра; query — слова для сцен); n — новое открытие сбрасывает окно. Показана, пока view === 'gallery'
  const [libGallery, setLibGallery] = useState(null);
  // Вкладка галереи, на которой закончили: следующий вход с шапки — на ней же (первый вход — по тому, что есть). «Поиск» не в счёт: без
  // слов, с которыми его открыли («Похожие», «Все»), он пуст
  const galleryTab = useRef(null);
  // Игра, которую выплюнул мимик (пять щелчков по знаку): окно открывается уже на ней
  const [pickerStart, setPickerStart] = useState(null);
  const closePicker = useMemo(() => () => { setPickerOpen(false); setPickerStart(null); }, []);
  const spitTimer = useRef(0);
  useEffect(() => () => clearTimeout(spitTimer.current), []);
  // Игра в рамке на весь экран (launchGame → событие rpg-play): { game, url, origin }
  const [playing, setPlaying] = useState(null);
  // Переход «Играть» (LaunchIntro): { game, from } с нажатия до чёрного экрана и запущенной игры. Ошибка запуска
  // (rpg-intro-end) убирает слой сразу
  const [intro, setIntro] = useState(null);
  useEffect(() => {
    const start = (e) => setIntro((cur) => cur || e.detail);
    const end = () => setIntro(null);
    window.addEventListener('rpg-intro', start);
    window.addEventListener('rpg-intro-end', end);
    return () => { window.removeEventListener('rpg-intro', start); window.removeEventListener('rpg-intro-end', end); };
  }, []);
  // Игру отдали другому устройству («Продолжить на телефоне», GameFrame): { game, device } — внизу экрана «Вернуть сюда»
  const [handed, setHanded] = useState(null);
  useEffect(() => {
    // Игра запустилась («Начать и позвать» из «Вместе», приглашение, «Играть здесь») — окно «Вместе» закрываем: после игры оно не всплывает
    const onPlay = (e) => { setPlaying(e.detail); setHanded(null); setHubOpen(false); };
    window.addEventListener('rpg-play', onPlay);
    return () => window.removeEventListener('rpg-play', onPlay);
  }, []);
  const [catalogKey, setCatalogKey] = useState(0);
  // С чего открыть «Найти»: выдача itch.io или «Отложенные» (findData.js). Страница перезагрузилась на этой вкладке — с того, что выбрали в прошлый раз
  const [catalogTab, setCatalogTab] = useState(() => findStartTab());
  // «Отложенные»: игры, отложенные закладкой
  const [wishlist, setWishlist] = useState({ items: [] });
  const [wishReady, setWishReady] = useState(false);
  // Полная проверка библиотеки («Проверить всё» в ревизии). Её ход сервер шлёт по сокету всем
  // устройствам: полоса под шапкой видна и с закрытым окном. В ref — для обработчиков сокета
  const [check, setCheck] = useState(null);
  const checkRef = useRef(null);
  // Сколько игр ещё ждёт сбора метаданных — приходит с сервера по сокету
  const [scrapeLeft, setScrapeLeft] = useState(0);
  // Очередь поиска на паузе (игры ждут) и открыто ли окно очереди
  const [scrapePaused, setScrapePaused] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  
  useEffect(() => {
    localStorage.setItem('rpg_lang', lang);
    // Язык страницы — для читалок, переносов и переводчика браузера
    document.documentElement.lang = lang;
  }, [lang]);
  
  useEffect(() => {
    localStorage.setItem('rpg_blur', blurCovers ? '1' : '0');
  }, [blurCovers]);

  const t = locale(lang);
  // Подпись вкладки — ниже, вместе с замком и маскировкой (privacy.js): ей нужно знать, кто вошёл
  // Обработчики сокета заводятся один раз, а язык могут сменить потом
  const tRef = useRef(t);
  useEffect(() => { tRef.current = t; }, [t]);

  // Поиск — на сессию: найденный на неделе назад текст молча прятал бы игры. Порядок, статус, жанр, язык и подборка переживают
  // новую вкладку и перезапуск — но только выбранные руками: «Все» с Главной и тег из окна игры — разовый заход (libraryPick.js)
  const [searchQuery, setSearchQuery] = useState(() => { try { return sessionStorage.getItem('rpg_search') || ''; } catch { return ''; } });
  const [libPick, setLibPick] = useState(loadPick);
  // Язык — по тексту самой игры: «всё, во что можно играть на русском» — одним выбором. Подборка — своя, '' — все (подборка может
  // называться как угодно, и «all» тоже)
  const { sort: currentSort, status: statusFilter, tag: selectedTag, lang: langFilter, list: listPick } = libPick.now;
  const pickOwn = (patch) => setLibPick((s) => choose(s, patch));
  const setSelectedTag = (tag) => pickOwn({ tag });
  const setCurrentSort = (sort) => pickOwn({ sort });
  const setStatusFilter = (status) => pickOwn({ status });
  const setLangFilter = (code) => pickOwn({ lang: code });
  const setListFilter = (list) => pickOwn({ list });
  // Подборку могли удалить, пока страница была закрыта: тогда как все
  const allLists = useMemo(() => [...new Set(games.flatMap((g) => g.lists || []))].sort((a, b) => a.localeCompare(b)), [games]);
  const listFilter = allLists.includes(listPick) ? listPick : '';

  useEffect(() => { try { sessionStorage.setItem('rpg_search', searchQuery); } catch { /* не запомнится — не страшно */ } }, [searchQuery]);
  const ownPick = libPick.own || libPick.now;
  useEffect(() => { savePick(ownPick); }, [ownPick]);

  // Фильтр библиотеки по тому, что нарисовано (сервер: gallery.js, libraryTags). Не запоминаем, как и поиск: разбор кадров идёт,
  // сводка меняется — поэтому и читаем её заново при каждом открытии панели. Только размеченные игры: про остальные нечего сказать
  const [picYes, setPicYes] = useState([]);
  const [picNo, setPicNo] = useState([]);
  const [picPanel, setPicPanel] = useState(false);
  const [picIndex, setPicIndex] = useState(null);   // { covered, games: Map(игра → Map(тег → кадров)) }
  const picBtn = useRef(null);
  // Есть ли у этого человека разобранные игры и избранное: без них панель открылась бы с одной фразой, а пункты меню — с «пока пусто».
  // Лёгкий ответ, сам список — при открытии. Спрашиваем при смене страницы и при открытии меню: разбор идёт, сердечки ставят.
  // null — ответа ещё нет или сервер не ответил: пункты меню тогда на месте, прятать что-то по незнанию нельзя
  const [picInfo, setPicInfo] = useState(null);
  const picAny = !!picInfo?.tagged;
  const fetchPicInfo = useCallback(() => fetch('/api/pictures/status?peek=1&tagged=1').then((r) => (r.ok ? r.json() : null)).catch(() => null), []);
  const askPicInfo = useCallback(() => fetchPicInfo().then((d) => d && setPicInfo(d)), [fetchPicInfo]);
  const onMenuOpen = useCallback(() => { askPicInfo(); loadLibraryGallery().catch(() => {}); }, [askPicInfo]);
  useEffect(() => {
    if (!picPanel) return undefined;
    let alive = true;
    fetch('/api/pictures/games').then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status))))).then((d) => {
      if (!alive) return;
      const games = new Map(Object.entries(d.games).map(([id, row]) => {
        const tags = new Map();
        for (let k = 0; k < row.length; k += 2) tags.set(d.tags[row[k]], row[k + 1]);
        return [id, tags];
      }));
      setPicIndex({ covered: d.covered, games });
    }, () => { if (alive) setPicIndex((was) => was || { covered: 0, games: new Map() }); });
    return () => { alive = false; };
  }, [picPanel]);
  const picOn = picYes.length + picNo.length > 0;
  const picOf = useCallback((id) => picIndex?.games.get(id), [picIndex]);
  const pickPic = (tag) => { setPicYes(picYes.includes(tag) ? picYes.filter((x) => x !== tag) : [...picYes, tag]); setPicNo(picNo.filter((x) => x !== tag)); };
  const notPic = (tag) => { setPicNo(picNo.includes(tag) ? picNo.filter((x) => x !== tag) : [...picNo, tag]); setPicYes(picYes.filter((x) => x !== tag)); };
  const resetPic = () => { setPicYes([]); setPicNo([]); };

  const filtersActive = !!searchQuery || selectedTag !== 'all' || statusFilter !== 'all' || langFilter !== 'all' || !!listFilter || picOn;
  const onlySearch = !!searchQuery && selectedTag === 'all' && statusFilter === 'all' && langFilter === 'all' && !listFilter && !picOn;
  // Всё отобранное снять, набранное в поиске оставить: «Показать все найденные»
  const showFound = () => { resetPic(); pickOwn(NO_FILTERS); };
  const resetFilters = () => { showFound(); setSearchQuery(''); };

  // Две страницы, как у Steam и Jellyfin: «Главная» — то, к чему возвращаются (продолжить, недавние,
  // не начатые, новые), «Библиотека» — все игры с поиском и фильтрами. Раньше всё шло одной лентой:
  // три полки по 12 обложек с повторами, а под ними ещё все игры — больше сотни обложек подряд.
  // «Найти» — третья страница: раньше она открывалась окном из меню «⋯», и о ней мало кто знал. «Галерея» — четвёртая (view
  // 'gallery'): раньше окно из меню; сами окна галереи (LibraryGallery) остались, но шапка над ними на месте, и вкладка подчёркнута
  const [view, setView] = useState(() => (['library', 'new'].includes(sessionStorage.getItem('rpg_view')) ? sessionStorage.getItem('rpg_view') : 'home'));
  // Каждая открытая вкладка — своя запись в истории (ViewLayer, layers.js): Библиотека → Найти → «Назад» возвращает в Библиотеку, а не
  // на «Главную». Вкладка, что уже в стопке, не добавляется — стопка сворачивается до неё (вкладок четыре, а не бесконечная лента).
  // У галереи записи нет здесь: её окна кладут свои (LibraryGallery), и «Назад» закрывает окно, оставляя стопку как была. Кроме рамки
  // «Загружаю» (Shell, пока не пришёл код вкладки на медленной сети): записи у неё нет, и «Назад» в эти секунды уходит на вкладку раньше.
  // Запись ей не даём: рамка стоит хотя бы один кадр при каждом входе, и каждый вход давал бы лишний шаг истории туда и обратно
  const [trail, setTrail] = useState(() => (view === 'home' ? [] : [view]));
  const trailRef = useRef(trail);
  useEffect(() => { trailRef.current = trail; }, [trail]);
  // Сменилась вкладка — стопка меняется тут же, при отрисовке (не в эффекте: лишний кадр с вкладкой без записи)
  const [trailView, setTrailView] = useState(view);
  if (trailView !== view) {
    setTrailView(view);
    if (view === 'home') { if (trail.length) setTrail([]); }
    else if (view !== 'gallery') {
      const at = trail.indexOf(view);
      if (at < 0) setTrail([...trail, view]);
      else if (at < trail.length - 1) setTrail(trail.slice(0, at + 1));
    }
  }
  // Страница под галереей — та, с которой её открыли (она остаётся на месте, окна галереи лежат поверх): закрыли галерею — прокрутка и
  // открытое окно игры там же, где были
  const shown = view === 'gallery' ? (trail.at(-1) || 'home') : view;
  // После перезагрузки — страница, а не галерея: из «Галереи» вернёмся туда, откуда в неё пришли (как было, пока галерея была окном)
  useEffect(() => { sessionStorage.setItem('rpg_view', shown); }, [shown]);
  // Библиотека ставит своё место сама (libraryPlace.js, ниже)
  useEffect(() => { if (shown !== 'library' && shown !== 'home') window.scrollTo(0, 0); }, [shown]);
  // Главная: «Назад» (leaveView) — туда, где с неё ушли: «Все» стоит под полкой внизу, и её пришлось бы искать заново. Вкладкой — с начала
  const homeAt = useRef({ y: 0, back: false });
  useLayoutEffect(() => {
    if (shown !== 'home') return undefined;
    const at = homeAt.current, top = at.back ? at.y : 0;
    at.y = top;
    at.back = false;
    const put = () => window.scrollTo({ top, behavior: 'instant' });
    put();
    // Браузер на «Назад» ставит своё — запомненное уже после ухода, то есть ноль: тем же кадром ставим ещё раз
    const frame = requestAnimationFrame(put);
    const onScroll = () => { at.y = window.scrollY; };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => { cancelAnimationFrame(frame); window.removeEventListener('scroll', onScroll); };
  }, [shown]);
  // Разовый заход кончился на Главной. «Найти» и Галерея его не кончают: «Назад» возвращает ровно к тому, что было на экране
  if (view === 'home' && libPick.own) setLibPick(leave);
  const mainRef = useRef(null);
  // Смена страницы (Главная, Библиотека, Галерея, Найти) — короткое проявление, а не подмена за кадр (tabInk.js)
  useFadeOnChange(mainRef, shown);
  // «Назад» с вкладки i: стопка до неё, а на экране — предыдущая вкладка (или «Главная»)
  const leaveView = (i) => {
    const rest = trailRef.current.slice(0, i);
    trailRef.current = rest;
    setTrail(rest);
    homeAt.current.back = !rest.length;
    setView(rest.at(-1) || 'home');
  };
  // Любой вход в галерею — на это место, с нужной вкладкой: «Все» под поиском, «Похожие» из кадра, шапка
  // Первый вход с шапки ждёт ответ сервера — это нажатие (свой объект). Второе нажатие на «Галерею» в это время ничего не делает
  // (повторный n сбросил бы вкладку), а любой другой вход в галерею или другая вкладка шапки его отменяют: пришедший ответ тогда не
  // уводит человека обратно в галерею
  const galleryAsk = useRef(null);
  const openGallery = useCallback((tab, extra = {}) => {
    galleryAsk.current = null;
    setLibGallery((p) => ({ tab, q: '', like: null, query: '', ...extra, n: (p?.n || 0) + 1 }));
    setView('gallery');
  }, []);
  // Вход с шапки: где закончили, а в первый раз — на том, что есть (свежий ответ сервера: сердечко могли поставить только что)
  const startGallery = async () => {
    if (galleryTab.current) { openGallery(galleryTab.current); return; }
    if (galleryAsk.current) return;
    const ask = {};
    galleryAsk.current = ask;
    loadLibraryGallery().catch(() => {});
    // Медленный ответ не держит вкладку: через 0,3 с открываем на ленте (без разбора она сама скажет, что пусто). Ответ обычно
    // за миллисекунды, а долгое ожидание бывало, только пока сервер занят сборкой
    const info = (await Promise.race([fetchPicInfo(), new Promise((res) => setTimeout(res, 300))])) || picInfo;
    if (galleryAsk.current !== ask) return;
    openGallery(!info || info.analysis?.on || info.tagged ? 'feed' : info.faved ? 'favs' : 'scenes');
  };
  // Вкладка сменилась любым путём («Назад», пункт меню), пока ждём ответ, — вход в галерею отменён
  useEffect(() => { if (view !== 'gallery') galleryAsk.current = null; }, [view]);
  // Закрыть галерею (×, Escape, «Назад»): на вкладку, с которой пришли
  const closeGallery = () => setView(trailRef.current.at(-1) || 'home');
  useEffect(() => {
    const open = (e) => openGallery('search', { q: String(e.detail?.q || ''), like: e.detail?.like || null });
    window.addEventListener('rpg-pictures', open);
    return () => window.removeEventListener('rpg-pictures', open);
  }, [openGallery]);
  // Разовый заход: «Все» на Главной, подборка и тег в окне игры. Прежние поиск и фильтры на это время сняты все: останься хоть один,
  // Библиотека могла бы оказаться пустой по причине, которой не видно
  const visitLibrary = (patch) => {
    setSelectedGame(null);
    resetPic();
    setSearchQuery('');
    setLibPick((s) => visit(s, patch));
    setView('library');
  };
  const showShelf = (key) => (key.startsWith('list:') ? openList(key.slice(5)) : showLibraryOf(key));
  const openList = (name) => visitLibrary({ list: name });
  // Переименовать (name) или удалить подборку. Сначала на экране, потом на сервере: не вышло — вернём только списки этих игр,
  // остальное за это время могло измениться. Имя существующей с другим регистром — та же подборка, как и при добавлении игры
  const changeList = async (from, name) => {
    const to = name && (allLists.find((x) => x !== from && x.toLowerCase() === name.toLowerCase()) || name);
    const before = new Map(games.filter((g) => g.lists?.includes(from)).map((g) => [g.id, g.lists]));
    const was = libPick;
    const swap = (list) => [...new Set(list.flatMap((x) => (x === from ? (to ? [to] : []) : [x])))];
    setGames((prev) => prev.map((g) => (g.lists?.includes(from) ? { ...g, lists: swap(g.lists) } : g)));
    // Фильтр идёт за новым именем: и на экране, и в своём выборе, если он на этой же подборке
    setLibPick((s) => swapPick(s, 'list', from, to || ''));
    try {
      const res = await fetch('/api/games/lists/change', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(to ? { from, to } : { from }) });
      if (!res.ok) throw new Error(String(res.status));
    } catch {
      setGames((prev) => prev.map((g) => (before.has(g.id) ? { ...g, lists: before.get(g.id) } : g)));
      setLibPick((s) => ({ ...s, now: { ...s.now, list: was.now.list }, own: s.own && { ...s.own, list: (was.own || was.now).list } }));
      showToast(t.lists_err, 'error');
    }
  };
  const deleteList = async (name) => {
    if (await confirmDialog({ title: t.lists_delete_q(name), text: t.lists_delete_text, confirmLabel: t.lists_delete })) changeList(name);
  };
  const showLibraryOf = (key) => visitLibrary({ played: { sort: 'recent' }, unplayed: { status: 'new', sort: 'newest' }, added: { sort: 'newest' } }[key]);
  // Искать начинают и с главной — найденное показывает библиотека
  const search = (query) => {
    setSearchQuery(query);
    if (query.trim()) setView('library');
  };

  // Кнопку «Добавить игру» на телефоне убрали в меню, а сама загрузка живёт в панели:
  // панель кладёт сюда функцию, которая открывает выбор файла
  const openUploadRef = useRef(null);

  const [selectedGame, setSelectedGame] = useState(null);
  const [authMode, setAuthMode] = useState(null);
  // Кто вошёл (me.js). Владелец видит всё; остальные люди — библиотеку, свои сейвы и заметки. Состоянием, чтобы страница
  // перерисовалась после входа; остальные части читают isOwner() из me.js
  const [me, setMe] = useState(currentMe);
  const owner = !me || me.isOwner;
  // Имя, картинка или роль человека изменились (он сам или главный администратор, на этом устройстве или другом): шапка и
  // «Мой профиль» берут их из me. Нет ответа — остаётся прежнее
  const refreshMe = async () => {
    const before = currentMe();
    const now = await loadMe();
    setMe(now || before);
  };
    // Вошёл ли пользователь: виджеты, которым нужен вход, показываем только после него
  const [isAuthed, setIsAuthed] = useState(false);
  // Главная показана — догружаем окна, что открывают чаще всего: игра, запуск, «Вместе». Не раньше: до неё они делили бы сеть и
  // процессор с тем, чего человек ждёт
  useEffect(() => {
    if (!isAuthed) return undefined;
    const go = () => { for (const View of [GameModal, GameFrame, TogetherView, InviteSheet, JdLinkPanel]) View.load().catch(() => {}); };
    const timer = setTimeout(go, 400);
    return () => clearTimeout(timer);
  }, [isAuthed]);
  // Заперли или вышли, пока открыта галерея: окна без входа не рисуются, а вкладка осталась бы подчёркнутой над пустотой
  useEffect(() => { if (!isAuthed && view === 'gallery') setView(trailRef.current.at(-1) || 'home'); }, [isAuthed, view]);
  // Кто вошёл, сервер сказал раньше списка игр (me.js): шапка с «Главная / Библиотека / Найти», «Добавить игру» и знаком человека
  // стоит сразу, а не появляется после списка и не сдвигает всё. Не загрузился список — в «Найти» всё равно можно перейти
  const signedIn = isAuthed || (!!me && !me.mustChange && !authMode);
  useEffect(() => { if (isAuthed) askPicInfo(); }, [view, isAuthed, askPicInfo]);
  // Права человека: кнопка «Добавить игру» и ход загрузок. Изменил владелец — приходит rights-changed, страница не перезагружается
  const canUpload = signedIn && (owner || !!me?.rights?.upload);
  // Замок и маскировка (privacy.js). Заперто — вместо библиотеки экран с PIN (LockScreen), в странице остаётся только рамка
  // игры, скрытая и на паузе. Идёт вход (authMode) — замка нет: пароль сильнее PIN
  const prv = usePrivacyGuard(signedIn ? me : null, signedIn);
  // Обложки скрыты или заперто — вкладка подписана нейтрально: на панели вкладок не видно, что открыто. С маскировкой
  // подпись и значок — выбранные в настройках: всегда или только на это время
  const tabHidden = blurCovers || prv.locked;
  const { disguise, as: disguiseAs } = prv.settings;
  useEffect(() => {
    document.title = tabTitle(t, { disguise, as: disguiseAs }, tabHidden);
    applyFavicon(disguise === 'always' || (disguise === 'hidden' && tabHidden) ? disguiseAs : null);
  }, [tabHidden, disguise, disguiseAs, t]);
  const seesJobs = isAuthed && (owner || !!me?.rights?.view);
  // «Сейчас здесь» (hereNow.js) и приглашения (invites.js): страница говорит серверу, что она здесь, и держит списки. Название игры у человека —
  // только из тех, что открыты вам: сервер называет игру, лишь если человек сам включил «Показывать, во что играю» и она вам открыта
  useHereDriver({ authed: isAuthed, me, locked: prv.locked });
  useAttachInvites(isAuthed, t);
  // Советы и картинки друзей (friendMail.js): ящик, тосты о новом и ответе друга. Игру из тоста открывает свежий handleOpenGameById
  const openByIdRef = useRef(null);
  useEffect(() => (isAuthed ? attachFriendMail({
    onNew: ({ recs, pics }) => {
      const F = tRef.current.friendmail;
      const first = recs[0] || pics[0];
      if (!first) return;
      // Названия игры в тосте нет: оно может быть у скрытой игры
      showToastNow(recs[0] ? F.rec_new(first.name) : F.pic_new(first.name), 'info', { label: F.open, onClick: () => { hideToast(); openByIdRef.current?.(first.game, 'friendmail'); } });
    },
    onAnswer: ({ game, name, answer }) => {
      const F = tRef.current.friendmail;
      showToastNow(F.answer_toast(name, F.answers[answer] || answer), 'info', { label: F.open, onClick: () => { hideToast(); openByIdRef.current?.(game); } });
    },
  }) : undefined), [isAuthed]);
  const inv = useInvites();
  const hereRaw = useHereNow();
  // «Позвать…»: { game } из окна игры или { person } из «Сейчас здесь»
  const [inviteFor, setInviteFor] = useState(null);
  // «Искать по смыслу» (libraryWords.js): цену спрашиваем, когда открыта библиотека; найденное заменяет поиск по названию и порядок
  const words = useLibraryWords({ active: shown === 'library' && isAuthed && games.length > 0, lang });
  const wordsRes = words.res;
  const wordsWhy = useMemo(() => new Map((wordsRes?.items || []).map((x) => [x.id, x.why])), [wordsRes]);
  // Ушли из библиотеки — режим выключен: набранное на главной ищется по названию, а не подменяется прежним найденным
  const wordsClear = words.clear;
  useEffect(() => { if (shown !== 'library') wordsClear(); }, [shown, wordsClear]);
  // Найденное — ответ на тот запрос: набрали другое — снова обычный поиск
  const wordsQ = words.q;
  useEffect(() => { if (wordsQ && searchQuery.trim() !== wordsQ) wordsClear(); }, [wordsQ, searchQuery, wordsClear]);
  // Страница файла от закладки «В Mimikin»: окно подтверждения открывается после входа
  const [jdLink, setJdLink] = useState(firstJdLink);
  useEffect(() => {
    // Переход по ссылке с #jd=… внутри открытой страницы — это popstate: браузеры шлют его и при смене одного «#»
    const onHash = () => { const url = takeJdLink(); if (url) setJdLink(url); };
    window.addEventListener('popstate', onHash);
    return () => window.removeEventListener('popstate', onHash);
  }, []);

  // --- ЛЕНИВАЯ ЗАГРУЗКА (PAGINATION) ---
  const [page, setPage] = useState(1);
  const itemsPerPage = 24;
  const loaderRef = useRef(null);

  // Фильтры поменялись — снова с первой страницы. Сверяем при отрисовке, а не эффектом: эффект
  // сначала показал бы прежнюю страницу и только следом — первую
  // Группировка меняет порядок так же, как сортировка. Номер захода — чтобы «Все» с Главной каждый раз открывало начало
  const look = useLibraryLook(games.length, picYes.length > 0 || !!wordsRes);
  const filterKey = [searchQuery, selectedTag, currentSort, statusFilter, langFilter, listFilter, ...picYes, '', ...picNo, wordsRes ? `words ${wordsRes.n}` : '', look.group, libPick.own ? libPick.n : ''].join('\u0000');
  // Ушли из библиотеки — панель «Теги картинок» закрываем: иначе при возврате она откроется сама
  const [picView, setPicView] = useState(view);
  if (picView !== view) {
    setPicView(view);
    setPicPanel(false);
  }
  const [pageFilters, setPageFilters] = useState(filterKey);
  if (pageFilters !== filterKey) {
    setPageFilters(filterKey);
    setPage(1);
  }
  useLibraryPlace({ on: shown === 'library' && isAuthed && !loading && !loadingShown && !prv.locked, key: filterKey, own: !libPick.own, page, setPage });

  // action — кнопка в тосте («Отменить»): с ним тост висит дольше, чтобы успеть нажать.
  // background — тост пришёл сам, не в ответ на нажатие (ход проверки по сокету): мимик на него не дрожит
  // ms — своё время жизни (сообщение HelpLine: 6–8 с, чтобы успеть нажать «Отменить», но не висеть десять)
  const showToast = (message, type = 'success', action = null, { background = false, ms = 0 } = {}) => {
    if (type === 'error' && !background) mood.error();
    showToastNow(message, type, action, ms);
  };
  // HelpLine (телефон): значок-переключатель без подписи сказал, что включился, — сообщением с «Отменить»
  useEffect(() => {
    const help = (e) => {
      const { message, ms, undo } = e.detail || {};
      if (message) showToast(message, 'info', { label: tRef.current.undo, onClick: () => { hideToast(); undo?.(); } }, { ms });
    };
    window.addEventListener('mimikin-help', help);
    return () => window.removeEventListener('mimikin-help', help);
  }, []);
  // «Играть» забирает игру с другого устройства (takeOverGame): пока ждём (до 10 с), строка тем же текстом, что у «Играть здесь». Уберёт её «готово»
  useEffect(() => {
    const wait = () => showToast(t.handoff.taking, 'info', null, { ms: 12000 });
    // Тост из глубины окна (теги картинок: «Скрыто везде» с «Отменить»): детали — { message, type, action }
    const say = (e) => {
      const { message, type = 'success', action } = e.detail || {};
      if (message) showToast(message, type, action && { label: action.label, onClick: () => { hideToast(); action.onClick(); } });
    };
    window.addEventListener('rpg-toast', say);
    window.addEventListener('rpg-handoff-wait', wait);
    window.addEventListener('rpg-handoff-done', hideToast);
    return () => { window.removeEventListener('rpg-toast', say); window.removeEventListener('rpg-handoff-wait', wait); window.removeEventListener('rpg-handoff-done', hideToast); };
  });

  // «Отложенные»: игры, отложенные закладкой
  const fetchWishlist = async () => {
    try {
      const res = await fetch('/api/wishlist');
      if (res.ok) {
        setWishlist(await res.json());
        setWishReady(true);
      }
    } catch { /* подтянется со следующим событием сервера */ }
  };

  // Новое состояние полной проверки. Шла и закончилась — на глазах или пока вкладка спала — итог
  // одной строкой (подробный — в ревизии); оборвал перезапуск сервера — так и говорим
  const applyCheck = (state) => {
    const was = checkRef.current;
    checkRef.current = state;
    setCheck(state);
    // Полная проверка — работа в фоне без своего мимика: шапка жуёт, пока она идёт
    mood.work('check', !!state.running);
    if (!was?.running || state.running) return;
    if (state.interrupted) showToast(tRef.current.check_interrupted, 'error', null, { background: true });
    else showToast(checkSummary(state, tRef.current), 'success');
  };

  // Идёт ли полная проверка и чем кончилась последняя. Пока вкладка спала, события сокета
  // могли пройти мимо — поэтому и при каждом возвращении на неё
  const fetchCheck = async () => {
    try {
      const res = await fetch('/api/check');
      if (res.ok) applyCheck(await res.json());
    } catch { /* придёт со следующим событием сервера */ }
  };

  // Из игры вернулись: наигранное время и прогресс поменялись
  const closeGame = () => {
    setPlaying(null);
    leaveGameFullscreen();
    // Рамку закрыли, пока шёл переход «Играть» (Назад): чёрный слой снимается только когда игра запущена — иначе он завис бы
    setIntro(null);
    fetchGames({ silent: true });
    // Строка «Продолжить» в окне игры и карточка на главной перечитывают, откуда продолжать (resumePoint.js)
    window.dispatchEvent(new Event(GAME_CLOSED));
  };

  // Сейвы, которые игра на адресе библиотеки (до сервера игр) не успела отправить без сети, лежат
  // в хранилище этого адреса, а игры теперь на другом — туда их не увидят. Досылаем отсюда: сервер
  // сам решит, чей сейв новее, и старый не затрёт. Имя игры в ключе бывает прежним, «исправленным»
  useEffect(() => {
    // Очереди в этом браузере — владельца (у людей ключ с их id, игра досылает их сама). Человеку чужую очередь слать нельзя:
    // она легла бы в его сейвы
    if (!games.length || !isOwner()) return;
    const legacy = (id) => id.replace(/[^a-zA-Z0-9._\-а-яА-Я]/g, '_');
    const byName = new Map();
    for (const g of games) { byName.set(g.id, g.id); if (!byName.has(legacy(g.id))) byName.set(legacy(g.id), g.id); }
    let keys;
    try { keys = Object.keys(localStorage).filter((k) => k.startsWith('_rpg_offline_queue_')); } catch { return; }
    for (const storageKey of keys) {
      const id = byName.get(storageKey.slice('_rpg_offline_queue_'.length));
      let queue = null;
      try { queue = JSON.parse(localStorage.getItem(storageKey) || 'null'); } catch { /* битая — пропускаем */ }
      if (!id || !queue || typeof queue !== 'object') continue;
      Promise.all(Object.entries(queue).map(([key, payload]) => fetch(`/api/saves/${encodeURIComponent(id)}/${encodeURIComponent(key)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      }).then((r) => { if (!r.ok) throw new Error(r.status); })))
        .then(() => localStorage.removeItem(storageKey))
        .catch(() => { /* попробуем при следующем открытии */ });
    }
  }, [games.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  // «?join=КОД» — ссылка «Скопировать ссылку» из панели хозяина: сам параметр из адреса убираем, вход по коду — сразу
  useEffect(() => {
    const code = joinParamRef.current;
    if (!isAuthed || !code) return;
    joinParamRef.current = '';
    const params = new URLSearchParams(window.location.search);
    params.delete('join');
    window.history.replaceState(null, '', `${window.location.pathname}${params.size ? `?${params}` : ''}`);
    if (code.length === 6) setJoining({ code });
  }, [isAuthed]);

  // Страницу открыли с «?play=<игра>» (обновили её во время игры) — открыть игру снова, когда список
  // загрузится. Ключ игры выдаётся заново: старый адрес рамки после выхода из библиотеки не годится.
  // С того же места, что «Продолжить» (самый свежий сейв, момент или «Где вышли»), а не с титула: так Safari на iPhone
  // возвращает выгруженную вкладку — открывает её заново по этому адресу. За это время могли играть на компьютере — игру забираем оттуда
  const playParamRef = useRef(new URLSearchParams(window.location.search).get('play'));
  useEffect(() => {
    const id = playParamRef.current;
    if (!id || !games.length) return;
    playParamRef.current = null;
    // Сам «?play=» из адреса убираем: рамка поставит его заново, а выход из игры вернёт чистый адрес
    const params = new URLSearchParams(window.location.search);
    params.delete('play');
    window.history.replaceState(null, '', `${window.location.pathname}${params.size ? `?${params}` : ''}`);
    const game = games.find((g) => g.id === id);
    if (game) takeOverGame(game).then(() => loadResume(game.id)).then((data) => launchGame(game, undefined, launchPoint(latestOf(data, t)))).catch(() => {});
  }, [games]); // eslint-disable-line react-hooks/exhaustive-deps

  const retryTimer = useRef(null);
  const retryDelay = useRef(0);
  useEffect(() => () => clearTimeout(retryTimer.current), []);
  const fetchGames = async ({ silent = false } = {}) => {
    // Тихое обновление — без индикатора: данные приехали сами, пользователь ничего не ждёт
    if (!silent) setLoading(true);
    try {
      const statusRes = await early('/api/setup/status');
      const statusData = await statusRes.json().catch(() => null);
      // Сервер перезапускается или прокси не достучался — это не «библиотека не настроена»: экран создания владельца
      // показывать нельзя, спросим снова чуть позже
      if (!statusRes.ok || typeof statusData?.initialized !== 'boolean') throw Object.assign(new Error(`setup/status: ${statusRes.status}`), { retry: true });

      if (!statusData.initialized) {
        setAuthMode('setup');
        setIsAuthed(false);
        setLoading(false);
        return;
      }

      // Страница спрашивала, кто вошёл, ещё до первой отрисовки; не ответили тогда — спросим теперь
      if (!currentMe()) await loadMe();
      setMe(currentMe());
      // Временный пароль (новый человек, сброс владельцем): библиотеки не видно, пока не выбран свой — сервер её и не отдаст
      if (currentMe()?.mustChange) {
        setAuthMode('change');
        setIsAuthed(false);
        setLoading(false);
        return;
      }
      // «Не показывать» — свой список у каждого вошедшего (/api/hide-tags открыт людям), не только у владельца. Просим его
      // вместе с играми и ждём до первой отрисовки сетки: иначе скрытые обложки на миг видны, а у человека без захода в
      // «Настройки» не прятались бы вовсе. Ждём не дольше 4 с: зависший ответ не держит библиотеку
      const hiddenP = Promise.race([loadHidden(), new Promise((r) => setTimeout(r, 4000))]);
      const response = await early('/api/games');
      if (response.status === 401) {
        setAuthMode('login');
        setIsAuthed(false);
        setLoading(false);
        return;
      }

      if (!response.ok) throw Object.assign(new Error(`games: ${response.status}`), { retry: true });
      const data = await response.json();
      clearTimeout(retryTimer.current);
      retryDelay.current = 0;
      setGamesError(false);
      await hiddenP;
      setGames(data);
      hundredth(data.length);
      // Игру могли изменить или удалить с другого устройства, пока окно открыто
      setSelectedGame(prev => {
        if (!prev) return null;
        const fresh = data.find(g => g.id === prev.game.id);
        return fresh ? { ...prev, game: fresh } : null;
      });
      setAuthMode(null);
      setIsAuthed(true);
      // «Отложенные» и полная проверка — вместе с играми: и после входа, и когда вкладку снова открыли
      fetchWishlist();
      // Полная проверка, любимые теги, знакомые языки и очередь поиска — настройки и работа владельца: человеку сервер
      // ответил бы отказом на каждый запрос
      if (isOwner()) {
        fetchCheck();
        loadFavoriteTags();
        // Знакомые языки — тоже здесь, а не при открытии окна: ответ приходил посреди полёта окна и перерисовывал его
        loadKnownLangs();
        // Очередь поиска: сколько ждут и не на паузе ли — полоса видна и до первого события сервера
        fetch('/api/games/lookup-queue').then((r) => (r.ok ? r.json() : null))
          .then((q) => { if (q) { setScrapeLeft(q.left); setScrapePaused(q.paused); } }).catch(() => {});
      }
      // Свежий список — тому, кто ждал его, чтобы сразу открыть игру из него (handleShelfMatch)
      return data;
    } catch (error) {
      console.error("Ошибка загрузки игр:", error);
      setGamesError(true);
      // Сервер не ответил (перезапуск, сеть) — повторяем тихо: одна цепочка, пауза 3, 6, 12… до 30 секунд
      if (error?.retry || error instanceof TypeError) {
        clearTimeout(retryTimer.current);
        retryDelay.current = Math.min(30000, (retryDelay.current || 1500) * 2);
        retryTimer.current = setTimeout(() => fetchGames({ silent: true }), retryDelay.current);
      }
    } finally {
      // Просили до кода и не понадобилось (вышли раньше) — к следующему разу устареет: владельца завели в другой вкладке, а здесь отказ
      forgetEarly();
      setLoading(false);
    }
  };

  // События от сервера прилетают пачкой: игра добавлена, посчитан размер, найдены теги.
  // Обновляем список один раз, через 800 мс после последнего события.
  const refetchTimer = useRef(null);
  const scheduleRefetch = () => {
    clearTimeout(refetchTimer.current);
    refetchTimer.current = setTimeout(() => fetchGames({ silent: true }), 800);
  };

  // Сокет — только со входом: без него сервер отвечает 403, и страница входа стучалась бы каждые 5 секунд.
  // После входа подключаемся сами, перезагрузка не нужна
  useEffect(() => {
    if (isAuthed) socket.connect();
    else socket.disconnect();
    // Загрузки JDownloader — у владельца и у человека с правом их видеть
    pollJobs(seesJobs);
  }, [isAuthed, seesJobs]);

  useEffect(() => {
    fetchGames();
    socket.on('scrape-success', (data) => {
      // Во время полной проверки данные ищутся для всех игр подряд: её ход виден в полосе под
      // шапкой, а уведомление на каждую игру только мешало бы
      // Сервер шлёт вид события и название, текст берём из переводов: готовая русская строка на en и de не годится
      const toast = data.kind && tRef.current.scrape_toast?.[data.kind];
      if (!checkRef.current?.running) {
        showToast(toast ? toast(data.title, data.count) : data.message, 'success');
        // Монета в шапке — как тост: во время полной проверки данные ищутся для всех игр, на каждую она не нужна
        mood.done();
      }
      scheduleRefetch();
    });

    // У человека остановилась игра или не открылись игры (api/src/services/gameTrouble.js): слышит только владелец, раз в час на устройство
    socket.on('game-trouble', (data) => {
      const T = tRef.current.game_trouble;
      showToast(data.kind === 'crash' ? T.crash(data.name, data.title || data.game) : T.unreachable(data.name), 'error', null, { background: true });
    });

    // Кто-то изменил библиотеку с другого устройства — тихо подтягиваем список
    socket.on('library-changed', () => scheduleRefetch());
    // Своё имя или картинку изменили (на другом устройстве или главный администратор): шапка перечитывает, кто вошёл
    // «Для других» (me.others) могло измениться и на другом устройстве: призраков перезапускаем, только если изменилось то, от чего они зависят
    const onAccount = () => { const before = ghostKey(); loadMe().then((now) => { if (now) setMe(now); announceOthers(before); }); };
    socket.on('account-changed', onAccount);
    socket.on('rights-changed', onAccount);
    // Вход этой вкладки закрыли (выход на другом устройстве, смена или сброс пароля): сервер оборвал связь сам. Страница
    // перезагружается и показывает вход. Выкладка новой версии рвёт связь по другой причине (transport close) — её не трогаем.
    // Выходят прямо здесь — не перезагружаем: ответ на выход ещё в пути (me.js, closedBySignOut)
    const onDisconnect = (reason) => { if (reason === 'io server disconnect' && !closedBySignOut()) window.location.reload(); };
    socket.on('disconnect', onDisconnect);
    socket.on('scrape-progress', ({ left, paused }) => { setScrapeLeft(left); setScrapePaused(!!paused); mood.work('queue', left > 0 && !paused); });
    // Поиск данных одной игры: шапка жуёт, пока он идёт (в очереди они идут один за другим)
    const lookups = new Set();
    const onLookupStart = ({ id }) => { lookups.add(id); mood.work('lookup', true); };
    const onLookupDone = ({ id }) => { lookups.delete(id); mood.work('lookup', lookups.size > 0); };
    socket.on('lookup-start', onLookupStart);
    socket.on('lookup-done', onLookupDone);
    // Новая игра встала на полку (после финала плашки загрузки, landing.js) — «готово» и в шапке
    const onLanded = () => mood.done();
    window.addEventListener('rpg-landed', onLanded);

    // Список «Отложенные» поменяли на другом устройстве
    socket.on('wishlist-changed', () => fetchWishlist());
    // Ход полной проверки
    socket.on('fullcheck', (state) => applyCheck(state));

    // Вернулись на вкладку: если в соседней вошёл другой человек, перезагружаем — иначе правки уйдут не тому
    const refresh = () => personChanged().then((other) => (other ? window.location.reload() : fetchGames({ silent: true })));
    const handleVisibilityChange = () => {
      if (!document.hidden) refresh();
    };
    const handlePageShow = (event) => {
      if (event.persisted) refresh();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pageshow', handlePageShow);

    return () => {
      clearTimeout(refetchTimer.current);
      socket.off('scrape-success');
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pageshow', handlePageShow);
      socket.off('library-changed');
      socket.off('game-trouble');
      socket.off('account-changed', onAccount);
      socket.off('rights-changed', onAccount);
      socket.off('disconnect', onDisconnect);
      socket.off('scrape-progress');
      socket.off('lookup-start', onLookupStart);
      socket.off('lookup-done', onLookupDone);
      window.removeEventListener('rpg-landed', onLanded);
      mood.work('lookup', false);
      mood.work('queue', false);
      socket.off('fullcheck');
      socket.off('wishlist-changed');
    };
    // Обработчики сокета заводятся один раз: функции, которые они зовут, трогают только setState и
    // ref (tRef, checkRef), поэтому свежие копии им не нужны
  }, []);

  // «Проверить всё» и «Отменить» в ревизии: сервер отвечает сразу, ход придёт по сокету.
  // Отменённая останавливается на ближайшей игре — итог придёт, когда она встанет
  const postCheck = async (path) => {
    try {
      const res = await fetch(path, { method: 'POST' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      applyCheck(await res.json());
    } catch {
      showToast(t.err_net, 'error');
    }
  };
  const startCheck = () => postCheck('/api/check');
  const cancelCheck = () => postCheck('/api/check/cancel');

  // «Отложенные» из вкладки «Найти»: отложить игру, убрать.
  // Убираем сразу, не дожидаясь сервера: закладка гаснет под пальцем
  const handleWishAdd = async (item) => {
    try {
      const res = await fetch('/api/wishlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(item),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const entry = await res.json();
      setWishlist(prev => ({ ...prev, items: [entry, ...prev.items.filter(x => x.key !== entry.key)] }));
    } catch {
      showToast(t.wish_error, 'error');
    }
  };
  const handleWishRemove = async (key) => {
    setWishlist(prev => ({ ...prev, items: prev.items.filter(x => x.key !== key) }));
    try {
      const res = await fetch(`/api/wishlist?key=${encodeURIComponent(key)}`, { method: 'DELETE' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch {
      showToast(t.wish_error, 'error');
      fetchWishlist();
    }
  };
  // «Все» в меню и переходы извне открывают «Найти» на нужном режиме. catalogKey — заново с этим началом, даже если
  // страница уже открыта. Память последнего выбора это не меняет (findData.js)
  const openCatalog = (tab) => {
    setCatalogTab(tab);
    setCatalogKey((k) => k + 1);
    setView('new');
  };

  // Вернуть игру из корзины — из тоста «Отменить» и из «Настроек → Корзина»
  // done — текст тоста: у файлов игры с полки свой («можно играть»)
  const restoreFromTrash = async (key, done = t.trash_restored) => {
    try {
      const res = await fetch(`/api/games/trash/${encodeURIComponent(key)}/restore`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw httpError(res, data);
      await fetchGames({ silent: true });
      showToast(done, 'success');
      return true;
    } catch (e) {
      showToast(errorText(t, e, { byStatus: { 409: t.trash_taken } }), 'error');
      return false;
    }
  };

  // Возвращает, удалилась ли игра. Спрашиваем своим окном: с обложкой и названием, что именно
  // удалится и что останется (сейвы)
  const handleDeleteGame = async (game) => {
    const ok = await confirmDialog({
      title: t.burn_title,
      name: game.displayTitle || game.title,
      cover: getCoverUrl(game, 360),
      text: t.burn_text,
      confirmLabel: t.burn,
      danger: true,
    });
    if (!ok) return false;

    try {
      const res = await fetch(`/api/games/${encodeURIComponent(game.id)}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (data.success) {
        setGames(prevGames => prevGames.filter(g => g.id !== game.id));
        // Игра в корзине 30 дней — «Отменить» возвращает её сразу, со всеми данными
        showToast(t.burn_done, 'success', data.trashKey ? { label: t.undo, onClick: () => { hideToast(); restoreFromTrash(data.trashKey); } } : null);
        return true;
      }
      showToast(errorText(t, { status: res.status, error: data.error }, { fallback: t.burn_err }), 'error');
    } catch {
      showToast(t.err_net, 'error');
    }
    return false;
  };

  // «На полку»: файлы — в корзину, карточка, сейвы и время — здесь (services/trash.js). Окно игры остаётся открытым и
  // показывает, как вернуть; тост «Отменить» кладёт файлы назад сразу
  const handleShelveGame = async (game) => {
    const ok = await confirmDialog({
      title: t.shelf_q,
      name: game.displayTitle || game.title,
      cover: getCoverUrl(game, 360),
      text: t.shelf_text(game.size > 0 ? fmtSize(game.size, t) : ''),
      confirmLabel: t.shelf_confirm,
    });
    if (!ok) return false;
    try {
      const res = await fetch(`/api/games/${encodeURIComponent(game.id)}/shelf`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw httpError(res, data);
      await fetchGames({ silent: true });
      showToast(t.shelf_done, 'success', data.trashKey ? { label: t.undo, onClick: () => { hideToast(); restoreFromTrash(data.trashKey, t.shelf_restored); } } : null);
      return true;
    } catch (e) {
      showToast(errorText(t, e, { fallback: t.shelf_err }), 'error');
      return false;
    }
  };

  // «Похоже, это … с полки» (routes/games.js, shelf-match): «это она» — файлы новой встают на место игры с полки, окно
  // переходит на неё; «нет» — вопрос уходит и больше про эту игру не задаётся
  const handleShelfMatch = async (game, accept) => {
    try {
      const res = await fetch(`/api/games/${encodeURIComponent(game.id)}/shelf-match`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ into: game.shelfMatch.id, accept }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw httpError(res, data);
      const list = await fetchGames({ silent: true });
      if (!accept) return;
      const index = list ? list.findIndex((g) => g.id === data.id) : -1;
      if (index >= 0) setSelectedGame({ game: list[index], index });
      showToast(t.shelf_match_done, 'success');
    } catch (e) {
      showToast(errorText(t, e), 'error');
    }
  };

  // Загрузили как новую, а это, похоже, игра с полки — тост один раз за сессию; ответ — в окне игры
  const matchToasted = useRef(new Set());
  useEffect(() => {
    const fresh = games.filter((g) => g.shelfMatch && !matchToasted.current.has(g.id));
    if (!fresh.length) return;
    fresh.forEach((g) => matchToasted.current.add(g.id));
    const g = fresh[0];
    const open = () => {
      hideToast();
      const index = games.findIndex((x) => x.id === g.id);
      if (index >= 0) setSelectedGame({ game: games[index], index });
    };
    showToast(t.shelf_match_toast(g.shelfMatch.title), 'info', { label: t.jd_open_game, onClick: open });
  }, [games]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleRateGame = async (id, ratingValue) => {
    setGames(prevGames => prevGames.map(g => g.id === id ? { ...g, rating: ratingValue } : g));
    try {
      await fetch(`/api/games/${encodeURIComponent(id)}/meta`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rating: ratingValue })
      });
    } catch { /* оценка уже на экране; не дошла — вернётся со следующим списком игр */ }
  };

  // Правим поле сразу на экране и следом отправляем на сервер.
  // Ждать ответ нельзя: звезда «моргала» бы на каждый клик.
  const patchGame = async (id, patch) => {
    setGames(prev => prev.map(g => g.id === id ? { ...g, ...patch } : g));
    setSelectedGame(prev => prev && prev.game.id === id ? { ...prev, game: { ...prev.game, ...patch } } : prev);
    try {
      // keepalive: заметка уходит и при закрытии вкладки
      const res = await fetch(`/api/games/${encodeURIComponent(id)}/meta`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
        keepalive: true,
      });
      if (!res.ok) showToast(t.err_status[res.status] || t.err_status.server, 'error');
    } catch {
      showToast(t.err_net, 'error');
    }
  };

  // Поправка серии из окна игры. Для двух игр — по очереди; вторая не записалась — первую возвращаем, на экране ничего не меняется
  const changeSeries = async (changes) => {
    const before = new Map(games.map((g) => [g.id, g.series || '']));
    const post = (id, series) => fetch(`/api/games/${encodeURIComponent(id)}/series`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ series }) });
    const done = [];
    try {
      for (const [id, series] of changes) {
        const res = await post(id, series);
        if (!res.ok) throw new Error(String(res.status));
        done.push(id);
      }
    } catch {
      await Promise.all(done.map((id) => post(id, before.get(id)).catch(() => {})));
      showToast(t.series_err, 'error');
      return false;
    }
    const next = new Map(changes);
    setGames((prev) => prev.map((g) => (next.has(g.id) ? { ...g, series: next.get(g.id) } : g)));
    return true;
  };

  const handleUpdateGame = (index, updatedGame) => {
    // 1. Обновляем игру в общем списке (чтобы на главной странице обложка поменялась)
    // Заметку и подборки человек мог поменять, пока шёл запрос: из его ответа они устарели
    setGames(prev => prev.map(g => g.id === updatedGame.id ? { ...updatedGame, notes: g.notes, lists: g.lists } : g));
    
    // 2. КРИТИЧЕСКИ ВАЖНО: Обновляем снимок в выбранной игре, чтобы модалка сразу перерисовала обложку!
    setSelectedGame(prev => prev ? { ...prev, game: { ...updatedGame, notes: prev.game.notes, lists: prev.game.lists } } : null);
  };

  const [leaving, setLeaving] = useState(false);
  // Выход закрывает вход только этого устройства (остальные остаются во входе); забытое устройство закрывается сменой пароля.
  // Предупреждаем, чтобы выход не был сюрпризом.
  const handleLogout = async () => {
    // Ответа ещё нет, а «Выйти» нажали снова — второй раз не спрашиваем и не шлём
    if (leaving) return;
    if (!(await confirmDialog({ title: t.logout_title, text: t.logout_text, confirmLabel: t.logout }))) return;
    setLeaving(true);
    const out = await signOut();
    setLeaving(false);
    if (!out) { showToast(t.srv_lost, 'error'); return; }
    // В библиотеке есть другие люди: запомненное этим человеком (поиск, вид, подборка) не должно достаться следующему,
    // а в памяти страницы оно осталось бы. Стираем и перезагружаем — страница начинается заново
    if (currentMe()?.shared) {
      forgetPreferences();
      window.location.reload();
      return;
    }
    setSettingsTab(null);
    // «Найти» без входа пусто — следующий вход с главной; «Библиотека» остаётся, как была
    setView((v) => (v === 'new' ? 'home' : v));
    setIsAuthed(false);
    setAuthMode('login');
  };

  // «Играть» с карточки или полки — сразу, без окна игры (время запуска отметит launchGame), с титула, как «Играть» в окне
  // игры: продолжает только карточка «Продолжить» на главной. resume — продолжить с самого свежего
  // сейва или момента: так возвращаются к игре, начатой на другом устройстве (HandoffBar, HandoffAway)
  // Второе нажатие, пока запуск идёт, игру ещё раз не запускает
  const launching = useRef(false);
  // Возвращает true, если игра открылась; false — запуск упал (тост уже показан); null — запуск уже идёт
  const startGame = async (game, from, resume) => {
    if (launching.current) return null;
    launching.current = true;
    // Полный экран просим сразу на нажатии: после первого await браузер уже откажет
    enterGameFullscreen();
    try {
      await withIntro(game, from, async () => {
        // Игра открыта на другом устройстве — сначала забираем её: сейвы оттуда долетят до того, как спросим, где продолжить
        await takeOverGame(game, launchSignal());
        const where = resume ? launchPoint(latestOf(await loadResume(game.id, launchSignal()), t)) : {};
        await launchGame(game, (updated) => setGames(prev => prev.map(g => g.id === updated.id ? updated : g)), where);
      });
      return true;
    } catch (e) {
      leaveGameFullscreen();
      showToast(errorText(t, e), 'error');
      return false;
    } finally {
      launching.current = false;
    }
  };
  const playGame = (game, from) => startGame(game, from, false);
  const resumeGame = (game, from) => startGame(game, from, true);
  // Полоса приглашения (InviteBar). Все три вызываются прямо в нажатии: полный экран и звук iPhone разрешены только оттуда.
  // «Открыть» (рядом) идёт с вашего места, не с места позвавшего; игру убрали из библиотеки — приглашение уже не действует
  const gone = () => showToast(t.invite.gone, 'error');
  const inviteOpen = async (i, withGhosts) => {
    const g = games.find((x) => x.id === i.game && !x.shelf);
    if (!g) { answerInvite(i.id, false); gone(); return; }
    if (withGhosts) setGhosts('on');
    // «Хорошо» уходит зовущему только когда игра правда открылась; упала — ему честно «не сейчас», а не «идёт»
    const ok = await resumeGame(g);
    if (ok === null) return;
    if ((await answerInvite(i.id, ok)).error === 'gone') gone();
  };
  const inviteJoin = async (i) => {
    primeGuestVideo();
    setJoining({ room: i.room });
    if ((await answerInvite(i.id, true)).error === 'gone') gone();
  };
  const here = hereRaw.map((p) => {
    const g = p.game ? games.find((x) => x.id === p.game && !x.shelf) : null;
    return g ? { ...p, title: g.displayTitle || g.title } : { id: p.id, name: p.name };
  });
  // «Начать и позвать»: ваша игра с комнатой «Играть вместе»; человека зовёт комната, когда откроется (GameFrame)
  const inviteTogether = async (game, personId) => {
    if (launching.current) return;
    launching.current = true;
    // Окно игры под рамкой закрываем: из него «Играть» и «Играть вместе» дали бы второй запуск
    setSelectedGame(null);
    enterGameFullscreen();
    try {
      await withIntro(game, null, () => launchGame(game, (updated) => setGames((prev) => prev.map((g) => (g.id === updated.id ? updated : g))), { together: true, invite: personId }));
    } catch (e) {
      leaveGameFullscreen();
      showToast(errorText(t, e), 'error');
    } finally {
      launching.current = false;
    }
  };

  // Ревизия знает только id, а окну игры нужен сам объект и его номер в списке
  const handleOpenGameById = (id, initial, from) => {
    const index = games.findIndex(g => g.id === id);
    if (index >= 0) setSelectedGame({ game: games[index], index, initial, from });
  };
  useEffect(() => { openByIdRef.current = handleOpenGameById; });

  // Все теги игр библиотеки — для «Любимых тегов» в настройках
  const libraryTags = useMemo(() => [...new Set(games.flatMap((g) => g.tags || []).map((x) => String(x).toLowerCase()))], [games]);

  const availableTags = useMemo(() => {
    const tagCounts = {};
    games.forEach(g => {
      if (g.tags && g.tags.length > 0) {
        g.tags.forEach(tg => { tagCounts[tg] = (tagCounts[tg] || 0) + 1; });
      }
    });
    return Object.keys(tagCounts)
      // Теги-одиночки только засоряют список. Найти такую игру по-прежнему можно поиском,
      // а выбранный тег оставляем всегда — иначе он исчезнет из списка прямо под курсором.
      .filter(tag => tagCounts[tag] >= 2 || tag === selectedTag)
      .sort((a, b) => a.localeCompare(b))
      .map(tag => ({ name: tag, count: tagCounts[tag] }));
  }, [games, selectedTag]);

  // Языки, которые есть в библиотеке, — для фильтра. Самые частые первыми
  const availableLangs = useMemo(() => {
    const counts = {};
    games.forEach(g => (g.textLang?.langs || []).forEach(code => { counts[code] = (counts[code] || 0) + 1; }));
    return Object.entries(counts)
      .sort((a, b) => b[1] - a[1])
      .map(([code, count]) => ({ code, count }));
  }, [games]);

  // Язык большинства игр — его на карточках не подписываем (см. GameCard)
  const usualLang = useMemo(() => {
    const counts = {};
    games.forEach(g => { const key = languageKey(g); if (key) counts[key] = (counts[key] || 0) + 1; });
    return Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  }, [games]);

  // «Не показывать» (hiddenTags.js): игры с тегом из списка человека. hiddenIn — id → запись списка, при любом способе: по ней
  // карточка пишет «Скрыта по тегу …». При «убирать» libGames — библиотека без них: из неё Главная, «Что поиграть?» и сетка.
  // Сам games остаётся полным: по нему открываются окна игр и считаются списки
  const hid = useHidden();
  const hiddenIn = useMemo(() => {
    const out = new Map();
    if (hid.tags.length) for (const g of games) { const hit = hiddenTagOf(g.tags, hid); if (hit) out.set(g.id, hit); }
    return out;
  }, [games, hid]);
  const libGames = useMemo(() => (hid.mode === 'hide' && hiddenIn.size ? games.filter((g) => !hiddenIn.has(g.id)) : games), [games, hid.mode, hiddenIn]);
  // Часы в играх для строки «N игр» на телефоне (шапки со сводкой там нет)
  const libHours = useMemo(() => Math.round(libGames.reduce((sum, g) => sum + (g.playtime || 0), 0) / 3600), [libGames]);

  // Последняя запущенная игра — первой на главной. Фильтры библиотеки главную не трогают. Игра с полки — не
  // «продолжить»: её файлов нет
  // Берём последнюю, в которую играли по-настоящему (gameStatus.js): открытые на пару минут остаются в «Не начато».
  // Настоящей игры ещё нет (только что поставили и открыли) — последняя запущенная, иначе главная была бы пустой. Пройденную и брошенную
  // продолжать не зовём, пока есть другая: она — первой в «Недавно играли»
  const continueGame = useMemo(() => {
    const launched = [...libGames].filter(g => g.lastPlayed && !g.shelf).sort((a, b) => b.lastPlayed - a.lastPlayed);
    const played = launched.filter(playedForReal);
    return played.find((g) => g.status !== 'done' && g.status !== 'dropped') || played[0] || launched[0] || null;
  }, [libGames]);

  // Игры с файлами: подборки главной и «Что играть?» — только из них, игру с полки сразу не запустить
  const onDisk = useMemo(() => libGames.filter((g) => !g.shelf), [libGames]);
  // Пять щелчков по мимику в шапке: он выплёвывает игру, и открывается подбор — уже на ней (pickerStart)
  const spitGame = () => {
    // Код окна грузим уже на пятом щелчке, пока летит обложка: иначе в первый раз за вкладку после неё пусто
    loadPicker();
    // Те же игры, что в окне подбора: с файлами и не скрытые. Оценённую он не предлагает (recommend.js, isCandidate): человек её уже знает
    const pool = onDisk.filter((g) => ['new', 'wish'].includes(effectiveStatus(g)) && !g.rating);
    if (!pool.length) return;
    const id = pool[Math.floor(Math.random() * pool.length)].id;
    const open = () => { setPickerStart(id); setPickerOpen(true); };
    clearTimeout(spitTimer.current);
    // Обложка летит из рта 320–480 мс, потом окно; «уменьшить движение» и вкладка в фоне — сразу окно
    const ms = mood.spit();
    if (ms) spitTimer.current = setTimeout(open, ms); else open();
  };
  // Ряд «Недавно играли» под сценой: те, во что играли до последней, — шесть, как на полке «Что дальше» под ним
  const recentGames = useMemo(
    () => onDisk.filter((g) => g.lastPlayed && playedForReal(g) && g.id !== continueGame?.id).sort((a, b) => b.lastPlayed - a.lastPlayed).slice(0, 6),
    [onDisk, continueGame],
  );
  // Игра, открытая на другом устройстве этого человека. Спрашиваем вместе со списком игр (signedIn), а не после него: ответ почти
  // всегда приходит раньше первой отрисовки. Та же игра, что в «Продолжить», — говорит сама сцена, другая — полоса под сценой
  const [elsewhere, clearElsewhere] = useHandoffNow(signedIn && shown === 'home');
  const inScene = !!elsewhere && elsewhere.game === continueGame?.id;
  const joinOwn = (g) => { primeGuestVideo(); setJoining({ own: g.id }); };

  // Поиск, язык и жанр — отдельно от статуса: по ним же считаются числа на чипах статусов, и видно,
  // сколько игр даст каждый статус при нынешних фильтрах
  const found = useMemo(() => {
    // «Своими словами»: найденные нейросетью, лучшие первыми, вместо поиска по названию. Игры, которой уже нет в списке, просто нет.
    // Нашли по смыслу — набранное в поле и есть тот запрос: по буквам его не отсеиваем, иначе оплаченный результат пропал бы
    if (wordsRes) {
      const byId = new Map(libGames.map((g) => [g.id, g]));
      return { list: wordsRes.items.map((x) => byId.get(x.id)).filter(Boolean) };
    }
    if (!searchQuery) return { list: libGames };
    const query = prepare(searchQuery);
    // Скрытая игра находится только названием целиком: так ничего не потеряно, а по части слова или тегу она не всплывёт
    const list = findGames(games, query, libGames === games ? null : hiddenIn);
    if (list.length) return { list, query };
    // Ни одной — забыли раскладку или опечатались: похожие, и строка над сеткой об этом говорит. Скрытых среди них нет
    const near = nearGames(libGames, searchQuery);
    return { ...near, near: near.list.length > 0 };
  }, [games, libGames, hiddenIn, searchQuery, wordsRes]);
  const searchedGames = found.list;
  // Жанр, язык и подборка поверх найденного. Отдельной функцией: лист «Фильтры» на телефоне считает «Показать N» для ещё не применённого выбора
  const narrow = useCallback((list, tag, lang, listName) => {
    let result = list;
    if (lang !== 'all') result = result.filter(g => g.textLang?.langs?.includes(lang));
    if (tag !== 'all') result = result.filter(g => g.tags && g.tags.includes(tag));
    if (listName) result = result.filter((g) => g.lists?.includes(listName));
    if (picOn) {
      result = result.filter((g) => {
        const have = picOf(g.id);
        return !!have && picYes.every((x) => have.has(x)) && !picNo.some((x) => have.has(x));
      });
    }
    return result;
  }, [picOn, picYes, picNo, picOf]);
  const matchedGames = useMemo(() => narrow(searchedGames, selectedTag, langFilter, listFilter), [narrow, searchedGames, selectedTag, langFilter, listFilter]);
  // Сколько игр останется при выбранных в листе жанре, языке и подборке (пустое — «все»); статус — нынешний
  const countWith = (d) => {
    const list = narrow(searchedGames, d.tag || 'all', d.lang || 'all', d.list || '');
    if (statusFilter === 'shelf') return list.filter((g) => g.shelf).length;
    return statusFilter === 'all' ? list.length : list.filter((g) => effectiveStatus(g) === statusFilter).length;
  };

  // Числа панели: сколько подходящих игр с каждым тегом, сужаются с каждым выбором
  const picCounts = useMemo(() => {
    const seen = new Map();
    let total = 0;
    if (picPanel) {
      for (const g of matchedGames) {
        const have = picOf(g.id);
        if (!have) continue;
        total++;
        for (const tag of have.keys()) seen.set(tag, (seen.get(tag) || 0) + 1);
      }
    }
    return { total, counts: [...seen].map(([tag, n]) => ({ tag, n })) };
  }, [picPanel, matchedGames, picOf]);

  const statusCounts = useMemo(() => {
    const counts = { all: matchedGames.length, shelf: 0 };
    for (const g of matchedGames) {
      const status = effectiveStatus(g);
      if (status) counts[status] = (counts[status] || 0) + 1;
      if (g.shelf) counts.shelf++;
    }
    return counts;
  }, [matchedGames]);

  // Какие статусы есть в библиотеке вообще: от этого зависит, какие чипы стоят. От поиска не зависит, иначе ряд прыгал бы при наборе
  const statusPresent = useMemo(() => {
    const present = { shelf: 0 };
    for (const g of libGames) {
      const status = effectiveStatus(g);
      if (status) present[status] = (present[status] || 0) + 1;
      if (g.shelf) present.shelf++;
    }
    return present;
  }, [libGames]);
  // «N скрыто» у чипов статусов: сколько игр убрал список «Не показывать»; найденная полным названием — уже не в счёт
  const hiddenCount = libGames === games ? 0 : hiddenIn.size - matchedGames.filter((g) => hiddenIn.has(g.id)).length;

  // Набрали в поиске — сначала те, у кого это в названии, и лишь потом нашедшиеся по тегу или студии: иначе Enter открывал чужую игру.
  // Внутри — выбранный порядок. В «Списке» с выбранным столбцом главный он: стрелка у столбца не должна врать
  const byMatch = !!found.query && !picYes.length && !(look.shown === 'list' && currentSort !== 'newest');
  const processedGames = useMemo(() => {
    let result = matchedGames;
    // Фильтруем по статусу
    if (statusFilter === 'shelf') {
      result = result.filter(g => g.shelf);
    } else if (statusFilter !== 'all') {
      result = result.filter(g => effectiveStatus(g) === statusFilter);
    }
    if (wordsRes) return result;
        // При равных значениях упорядочиваем по id: иначе порядок одинаковых игр «прыгает»
    const byId = (a, b) => a.id.localeCompare(b.id);
    // Выбран тег картинок — сначала игры, где таких кадров больше (у нескольких тегов — по самому редкому). Сортировка из списка
    // в это время скрыта (Toolbar)
    const picFrames = (g) => Math.min(...picYes.map((x) => picOf(g.id)?.get(x) || 0));
    // Столбцы списка: игры без значения — в конце при обоих направлениях, иначе «сначала меньшие» начинались бы с пустых строк
    const filled = (a, b, pick, dir, compare = (x, y) => x - y) => {
      const [x, y] = [pick(a), pick(b)];
      if (!x || !y) return (!x - !y) || byId(a, b);
      return dir * compare(x, y) || byId(a, b);
    };
    const nameOf = (g) => g.displayTitle || g.title || g.id;
    const versionOf = (g) => g.version || '';
    const statusRank = (g) => STATUS_ORDER.indexOf(shownStatus(g)) + 1;
    const ranks = byMatch && new Map(result.map((g) => [g.id, nameRank(g, found.query)]));
    result = [...result].sort((a, b) => {
      if (picYes.length) return picFrames(b) - picFrames(a) || byId(a, b);
      const closer = ranks ? ranks.get(a.id) - ranks.get(b.id) : 0;
      if (closer) return closer;
      switch (currentSort) {
        case 'newest':      return (b.addedAt || 0) - (a.addedAt || 0) || byId(a, b);
        case 'oldest':      return filled(a, b, (g) => g.addedAt, 1);
        case 'recent':      return (b.lastPlayed || 0) - (a.lastPlayed || 0) || byId(a, b);
        case 'rating_desc': return (b.rating || 0) - (a.rating || 0) || byId(a, b);
        case 'name':        return nameOf(a).localeCompare(nameOf(b));
        case 'name_desc':   return nameOf(b).localeCompare(nameOf(a));
        case 'version_desc': return filled(a, b, versionOf, -1, VERSIONS.compare);
        case 'version_asc': return filled(a, b, versionOf, 1, VERSIONS.compare);
        case 'status':      return filled(a, b, statusRank, 1);
        case 'status_rev':  return filled(a, b, statusRank, -1);
        case 'playtime_asc': return filled(a, b, (g) => g.playtime, 1);
        case 'rating_asc':  return filled(a, b, (g) => g.rating, 1);
        case 'size_desc':   return (b.size || 0) - (a.size || 0) || byId(a, b);
        case 'size_asc':    return filled(a, b, (g) => g.size, 1);
        case 'playtime':    return (b.playtime || 0) - (a.playtime || 0) || byId(a, b);
        default:            return 0;
      }
    });
    return result;
  }, [matchedGames, currentSort, statusFilter, picYes, picOf, wordsRes, found, byMatch]);

  // Высчитываем, какие игры показывать на текущей странице
  const visibleGames = processedGames.slice(0, page * itemsPerPage);
  const groups = useMemo(() => (look.group === 'none' ? null : groupGames(processedGames, look.group, t)), [processedGames, look.group, t]);
  // Карточки подряд, как на экране: страницы считают их, а не игры. Свёрнутые не считаются, игра из двух подборок считается дважды
  const openGames = useMemo(() => (groups ? groups.flatMap((g) => (look.shut.includes(g.key) ? [] : g.games)) : processedGames), [groups, processedGames, look.shut]);
  const gridItems = groups ? pageOfGroups(groups, look.shut, page * itemsPerPage) : visibleGames.map((game, n) => ({ game, key: game.id, n }));
  // Вид «Список»: столбцы, где у игр страницы есть данные (libraryLook.js)
  const listColumns = look.shown === 'list' ? listCols(processedGames, t) : null;
  const shownCount = new Set(gridItems.flatMap((item) => (item.game ? [item.game.id] : []))).size;
  // Серии — по всему списку, а не по найденному: от фильтра «Часть 2 из 3» не должна меняться
  const seriesOf = useMemo(() => detectSeries(games), [games]);
  const { setEl: libraryEl } = look;
  // Стрелки и буквы ведут к карточке, которой может ещё не быть: страницу рисуем сразу, чтобы тут же поставить на неё фокус
  useLibraryKeys(view === 'library' && isAuthed, () => {
    if (openGames.length <= page * itemsPerPage) return false;
    flushSync(() => setPage((p) => p + 1));
    return true;
  });
  // Галерея-вкладка оставляет шапку на месте: окна галереи (.gallery) начинаются под ней (header.css). Открыта поверх окна игры или
  // игры в рамке — как раньше, на весь экран: класс не ставим
  const galleryPage = view === 'gallery' && !selectedGame && !playing;
  useEffect(() => {
    document.documentElement.classList.toggle('lib-gallery-page', galleryPage);
    return () => document.documentElement.classList.remove('lib-gallery-page');
  }, [galleryPage]);
  const select = useLibrarySelect({ shown: processedGames, order: openGames, active: shown === 'library' && isAuthed, setGames, refresh: () => fetchGames({ silent: true }), showToast, t });
  const jumpToGame = (index) => {
    flushSync(() => setPage((p) => Math.max(p, Math.ceil((index + 1) / itemsPerPage))));
    const card = document.querySelector(`.library .game-card[data-game="${CSS.escape(processedGames[index].id)}"]`);
    if (card) showCard(card, 'start');
  };

  // Настройка IntersectionObserver
  useEffect(() => {
    const observer = new IntersectionObserver((entries) => {
      const target = entries[0];
      // Подгружаем следующую страницу, если элемент пересек границу видимости
      if (target.isIntersecting && openGames.length > page * itemsPerPage) {
        setPage(p => p + 1);
      }
    }, { rootMargin: '400px' });

    if (loaderRef.current) observer.observe(loaderRef.current);
    return () => observer.disconnect();
    // prv.locked: после замка список отрисован заново, и сторож подгрузки — уже другой элемент
  }, [openGames.length, page, itemsPerPage, view, prv.locked]);


  // Пустая библиотека: владельцу — приглашение добавить игру; человеку, которому не открыто ни одной, — прямое «пока нет игр»:
  // добавлять он ничего не может, а подсказка про папку на сервере ему ни к чему
  const emptyLibrary = isAuthed && !owner
    ? <StateView title={t.person_no_games_title} hint={t.person_no_games_hint} />
    : <Welcome t={t} canUpload={isAuthed && owner} onUpload={() => openUploadRef.current?.()} />;

  // Загрузка кончилась, сбоя нет, игр нет. games пуст и пока список идёт: без !loading панель мигала бы при каждом входе
  const noGames = !loading && !gamesError && games.length === 0;

  const bootScreen = <div className="auth-page auth-boot" aria-hidden="true"><div className="auth-brand"><BrandMark size={64} view="login" sleep /></div></div>;

  return (
    <div className={`app-container${blurCovers || prv.away ? ' covers-hidden' : ''}${prv.away ? ' away-blur' : ''}`}>
      {prv.locked && <LockScreen t={t} onMe={refreshMe} />}
      {prv.away && <div className="away-veil" tabIndex={-1}><span>{t.priv.away_back}</span></div>}
      {/* Заперто — библиотеки в странице нет: ни шапки, ни списков, ни окон. Рамка игры ниже стоит отдельно и переживает замок */}
      {!prv.locked && (<>
      <Header
        onDropGame={isAuthed ? playGame : undefined}
        t={t}
        // Пункты — одной подписью, без серой строки под ней: подпись и так понятна. Пункт есть, когда за ним что-то есть, иначе он
        // открывал бы пустой экран. «Отложенные» — вкладка «Найти»: есть новости — окно откроется на ней. «Проверить всё» — в ревизии.
        // У вещи одно место: «Во что поиграть?» — кубик у «Что дальше» на Главной (а кто ещё не играл — сцена подбора там же),
        // язык, копия, Telegram, пароль, ключи — в «Настройках», место на диске — в «Статистике → Место». Внизу меню — только «Выйти»
        onMenuOpen={isAuthed ? onMenuOpen : undefined}
        menuItems={isAuthed ? [
          // Только на телефоне: там кнопка на панели убрана, игры с телефона добавляют редко. Добавляет игры владелец и человек с правом загрузки
          ...(canUpload ? [{ key: 'upload', icon: <IconUpload />, group: 1, label: t.add_game, onClick: () => openUploadRef.current?.(), className: 'mobile-only' }] : []),
          // Подсказка при наведении — только владельцу: «Ревизия» (что проверить) и «Место» лежат во вкладках окна, и это не очевидно
          { key: 'library', group: 3, icon: <IconStats />, label: t.stats, tip: owner ? t.menu_library_tip : undefined, onClick: () => setLibraryTab('stats') },
          // «Вместе» — одно окно про других людей и свои устройства (TogetherHub): кто сейчас здесь, вход по коду, «Открыть на телефоне».
          // Число — сколько людей сейчас здесь, золотом, а не зелёным: это не новость, точки на кнопке оно не ставит
          { key: 'together', group: 3, icon: <IconTogether />, label: t.together.hub, count: here.length, onClick: () => setHubOpen(true) },
          // 'list' — без раздела: на телефоне «Настройки» начинаются со списка разделов, на компьютере — с «Общих»
          { key: 'settings', group: 3, icon: <IconSettings />, label: t.settings, onClick: () => setSettingsTab('list') },
          // Запереть сейчас: пункт есть, когда замок на этом устройстве включён и PIN задан
          ...(prv.armed ? [{ key: 'lock', group: 3, icon: <IconLock />, label: t.priv.menu_lock, onClick: lockNow }] : []),
        ] : []}
        onLogout={signedIn ? handleLogout : null}
        // Знак и имя — когда в библиотеке есть другие люди или поставлена картинка: у одного владельца без картинки шапка прежняя
        person={signedIn ? me : null}
        onPerson={() => setSettingsTab('account')}
        here={isAuthed ? here : undefined}
        // Уже на «Найти» — вкладка ничего не сбрасывает (поиск, открытая игра остаются)
        // «Галерея» — картинки всей библиотеки: лента, избранное, сцены, поиск. Первый вход — на том, что есть: без разбора картинок лента и
        // поиск показывают только «разбор выключен», а включить его обычный человек всё равно не может; дальше — где закончили.
        // Уже в «Галерее» — нажатие закрывает окна поверх неё («Кадры» игры из ленты, просмотр кадра, сцену) и возвращает на её вкладку:
        // на iPhone в режиме приложения жеста «Назад» нет, и это вход обратно в ленту
        // Наведение на «Найти»: кусок вкладки грузим заранее
        onWarm={signedIn ? loadCatalog : undefined}
        view={view} onView={signedIn ? (v) => {
          if (v !== 'gallery') galleryAsk.current = null;
          if (v === 'new') { if (view !== 'new') openCatalog(findStartTab({ wishEmpty: !wishlist.items.length })); return; }
          if (v === 'gallery') { if (view !== 'gallery') startGallery(); else closeOver((root) => !!root.querySelector(':scope > .gallery-head > .lib-tabs')); return; }
          // Вкладка уже открыта — наверх, как в приложениях iPhone: с конца длинного списка не листать
          if (v === view) { if (window.scrollY > 0) window.scrollTo({ top: 0, behavior: reducedMotion() ? 'instant' : 'smooth' }); return; }
          // Из «Найти» вкладкой — в свою Библиотеку; к разовому заходу возвращает «Назад»
          if (v === 'library' && shown !== 'library') setLibPick(leave);
          setView(v);
        } : null}
        // Полная проверка ищет данные для всех игр — её полоса (ниже) заменяет значок сбора метаданных
        // Значок — только владельцу: окно очереди открывается только ему, у остальных нажатие ничего бы не дало
        queue={owner && !check?.running && scrapeLeft > 0 ? { count: scrapeLeft, paused: scrapePaused, label: scrapePaused ? t.scrape_paused(scrapeLeft) : t.scrape_left(scrapeLeft), onOpen: () => setQueueOpen(true) } : null}
        toolsRef={setHeaderTools} searchRef={setHeaderSearch}
        onSecret={isAuthed ? spitGame : null}
        side={seesJobs && <JdDownloads t={t} onOpenGame={handleOpenGameById} />}
      />
      {isAuthed && owner && <DeployWait t={t} lang={lang} socket={socket} />}
      {check?.running && <CheckStrip check={check} t={t} onOpen={() => setLibraryTab('audit')} />}
      {shown === 'library' && games.length > 0 && <LibraryMast games={libGames} t={t} />}
      <Toolbar 
        toolsEl={headerTools}
        searchEl={view === 'home' || view === 'library' ? headerSearch : null}
        barEl={view === 'library' ? barTools : null} chipsEl={view === 'library' ? chipsHost : null}
        noSearch={noGames} countWith={countWith}
        // Человеку с правом загрузки плитки нет (emptyLibrary), кнопка у него единственная. Глаз без игр нужен, пока есть обложки в «Найти»
        showAdd={!(noGames && owner)} showEye={!noGames || view !== 'library' || blurCovers}
        blurCovers={blurCovers} setBlurCovers={setBlurCovers}
        searchQuery={searchQuery} setSearchQuery={search} filters={view === 'library' && !noGames}
        availableTags={availableTags} selectedTag={selectedTag} setSelectedTag={setSelectedTag}
        availableLangs={availableLangs} langFilter={langFilter} setLangFilter={setLangFilter} lang={lang}
        openUploadRef={openUploadRef} onOpenSettings={setSettingsTab}
        onSearchEnter={(play) => {
          // Самая подходящая: в группах первой на экране бывает и чужая. Свёрнутая группа — не в счёт
          const g = processedGames.find((x) => openGames.includes(x));
          if (!g) return;
          const from = flightFrom(document.querySelector(`.library .game-card[data-game="${CSS.escape(g.id)}"] .card-cover img`));
          if (play && !g.shelf) playGame(g, from); else handleOpenGameById(g.id, undefined, from);
        }}
        onTargetPicked={() => setSelectedGame(null)}
        currentSort={currentSort} setCurrentSort={setCurrentSort}
        onUploadSuccess={() => fetchGames({ silent: true })}
        t={t}
        showToast={showToast}
        canUpload={canUpload} authed={isAuthed}
        onOpenGame={handleOpenGameById}
        onOpenSpace={() => setLibraryTab('space')}
        lists={allLists} listFilter={listFilter} setListFilter={setListFilter} setFilters={pickOwn}
        picRef={picBtn} picTags={picAny || picOn ? { n: picYes.length + picNo.length, open: picPanel, ordered: picYes.length > 0, onClick: () => setPicPanel((on) => !on), reset: resetPic } : null}
        words={wordsRes ? { ordered: true } : null}
      />
      {view === 'library' && picPanel && picIndex && (
        <Suspense fallback={null}>
          <TagPanel t={t} anchor={picBtn} counts={picCounts.counts} total={picCounts.total} picked={picYes} not={picNo} onPick={pickPic} onNot={notPic} onReset={resetPic} result={t.lib_pic_games} none={t.lib_pic_none} under wide onClose={() => setPicPanel(false)} />
        </Suspense>
      )}
      
      {trail.map((v, i) => <ViewLayer key={i} onClose={() => leaveView(i)} />)}
      <main className={`content view-${shown}`} ref={mainRef}>
        {shown === 'new' && signedIn ? (
          // Код «Найти» догружается: до него — те же заготовки карточек, что потом в выдаче, а не пустое место под шапкой
          <Suspense fallback={<section className="catalog-page catalog-content catalog-boot" aria-busy="true">
            <div className="catalog-boot-head" />
            <div className="shelf-row find-open">{Array.from({ length: 12 }, (_, i) => <div key={i} className="shelf-card hot-skeleton" aria-hidden="true"><div className="shelf-cover" /></div>)}</div>
          </section>}>
          <Catalog
            key={catalogKey} asPage searchEl={view === 'new' ? headerSearch : null}
            t={t} lang={lang} initialSource={catalogTab}
            wishlist={wishlist.items}
            onWishAdd={handleWishAdd} onWishRemove={handleWishRemove}
            onClose={() => setView('home')}
            onOpenGame={handleOpenGameById}
            libraryCount={games.length}
            wishReady={wishReady} recheckStart={catalogKey === 0}
            onOpenSettings={setSettingsTab} settingsOpen={!!settingsTab}
          />
          </Suspense>
        ) : loading || loadingShown ? (
          // Мимик по центру места под сетку (через 250 мс, MimicLoader): быстрый ответ обходится без него
          <div className="library">
            <div className="library-wait"><MimicLoader size={48} col><span>{t.library_loading}</span></MimicLoader></div>
          </div>
        ) : shown === 'home' ? (
          games.length === 0 && gamesError ? (
            <div className="library">
              <StateView kind="error" title={t.games_error_title} hint={t.games_error_hint} onRetry={() => fetchGames()} retryLabel={t.retry} />
            </div>
          ) : games.length === 0 ? (
            <>
              <div className="library">
                {emptyLibrary}
              </div>
            </>
          ) : (
            <>
              {/* Сцена во всю ширину, под ней ряд «Недавно играли» — та же карточка, что у «Что дальше»: на Главной одна большая
                  картинка и ряды обложек одного вида (library.css, .home-wide). Ещё ничего не запускали — на месте
                  сцены выбор «Во что поиграть?», и пилюля с тем же вопросом у полки не нужна */}
              {continueGame ? (
                <div className="home-top home-wide">
                  <div className="home-continue">
                    <ContinueCard
                      game={continueGame}
                      t={t} lang={lang}
                      elsewhere={inScene ? elsewhere : null} onJoin={joinOwn}
                      onUpdateGame={(updated) => setGames(prev => prev.map(g => g.id === updated.id ? updated : g))}
                      showToast={showToast}
                      onOpen={(g, initial, from) => handleOpenGameById(g.id, initial, from)}
                    />
                  </div>
                </div>
              ) : (
                <PickScene games={onDisk} t={t} lang={lang} onOpen={(g, initial, from) => handleOpenGameById(g.id, initial, from)} onPlay={playGame} onShowAll={() => showShelf('unplayed')} />
              )}
              {isAuthed && <HandoffBar now={inScene ? null : elsewhere} games={games} t={t} onTaken={clearElsewhere} onPlay={(g) => resumeGame(g)} onJoin={joinOwn} />}
              {continueGame && recentGames.length > 0 && (
                <RecentShelf games={recentGames} t={t} lang={lang}
                  onOpen={(g, from) => handleOpenGameById(g.id, undefined, from)} onPlay={playGame} onShowAll={() => showShelf('played')} />
              )}
              <Shelves games={onDisk} onStage={continueGame?.id} t={t} lang={lang}
                onOpen={(g, from, initial) => handleOpenGameById(g.id, initial, from)} onPlay={playGame} onShowAll={showShelf} onRandom={continueGame ? () => setPickerOpen(true) : undefined} />
            </>
          )
        ) : (
          <>
            {listFilter && (
              <div className="library-bar">
                <ListBar key={listFilter} name={listFilter} count={games.filter((g) => g.lists?.includes(listFilter)).length} t={t} onRename={(to) => changeList(listFilter, to)} onDelete={() => deleteList(listFilter)} />
              </div>
            )}
            {games.length > 0 && (
              <div className={`library-bar lib-top${filtersActive && !onlySearch ? ' chosen' : ''}`}>
                {/* Телефон: короткая строка вместо шапки со сводкой (library.css); на компьютере счёт стоит в шапке страницы */}
                <span className="lib-top-count">{t.lib_count(libGames.length, libHours)}</span>
                <StatusChips value={statusFilter} onChange={setStatusFilter} t={t} shelf={statusPresent.shelf} counts={statusCounts} present={statusPresent} />
                {hiddenCount > 0 && <span className="hid-count" data-tip={t.hidden_n_hint}>{t.hidden_n(hiddenCount)}</span>}
                {/* Что искать (фильтры, порядок) и как показывать (вид, «Выбрать»): три значка. Первые два кладёт сюда Toolbar */}
                <div className="lib-ctl">
                  <div className="lib-actions" ref={setBarTools} />
                  <LookSwitch look={look} t={t} group={{ value: look.groupPick, onChange: look.setGroup, locked: picYes.length > 0, lists: allLists.length > 0 }} select={isAuthed ? select : null} />
                </div>
              </div>
            )}
            {/* Платный поиск по смыслу: мало нашлось по названию — предложение, нашлось по смыслу — итог и «Сбросить» */}
            {/* found — по поиску без чипов статуса и фильтров: «из N» — вся библиотека, и «2 из 120» не должно врать, когда чип что-то отсёк.
                Отсёк всё — строки нет: «Найдено 3» над пустой сеткой только сбивало бы, о скрытом говорит пустой экран */}
            {games.length > 0 && (
              <div className="lib-words-host">
                <WordsLine words={words} t={t} query={searchQuery.trim()} found={processedGames.length ? searchedGames.length : 0} near={found.near} total={libGames.length} />
              </div>
            )}
            {/* Выбранное в «Фильтрах» — чипами под рядом кнопок, а не над ним: ряд не уезжает из-под курсора, когда чип появился */}
            <div className="lib-chips-host" ref={setChipsHost} />
            {picOn && (
              <div className="library-bar">
                <Suspense fallback={null}>
                  <TagPicked t={t} picked={picYes} not={picNo} count={t.lib_pic_found(matchedGames.length, picIndex?.covered || 0)} hidden={[]} onPick={pickPic} onNot={notPic} onReset={resetPic} />
                </Suspense>
              </div>
            )}
            {/* Найденное стоит по совпадению — алфавит в нём начинается заново несколько раз, и буква вела бы не ко всем своим играм */}
            {(currentSort === 'name' || currentSort === 'name_desc') && !picYes.length && !byMatch && !groups && processedGames.length >= 30 && look.shown !== 'feat' && (
              <LibraryLetters games={processedGames} onJump={jumpToGame} t={t} />
            )}
            <div ref={libraryEl} className={`${look.className}${select.on ? ' picking' : ''}`} style={listColumns ? { '--list-cols': listTemplate(listColumns) } : undefined}>
              {look.shown === 'list' && processedGames.length > 0 && (
                <ListHead sort={currentSort} setSort={setCurrentSort} locked={picYes.length > 0 || !!wordsRes} byMatch={byMatch} t={t} cols={listColumns} />
              )}
              {gridItems.map((item) => {
                if (item.group) {
                  const open = !look.shut.includes(item.group.key);
                  return (
                    // Прямо в сетке, а не обёрткой вокруг карточек: виды, стрелки и страницы работают с .library > .game-card как обычно
                    <h2 key={item.key} className="lib-group">
                      <button type="button" aria-expanded={open} onClick={() => look.toggleShut(item.group.key)}>
                        <span className="lib-group-name">{item.group.title}</span>
                        <span className="lib-group-n">{item.group.games.length}</span>
                        <span className="lib-group-do">{open ? t.lib_group_fold : t.lib_group_unfold}</span>
                      </button>
                    </h2>
                  );
                }
                const { game, n: index } = item;
                return (
                  <GameCard 
                    key={item.key} game={game} index={index} look={look.shown} big={look.big}
                    onClick={(from) => setSelectedGame({ game, index, from })} 
                    onRate={handleRateGame}
                    onPlay={playGame}
                    t={t} lang={lang} usualLang={usualLang}
                    frames={picYes.length === 1 ? picOf(game.id)?.get(picYes[0]) : undefined}
                    why={wordsRes ? wordsWhy.get(game.id) : undefined}
                    picking={select.on} picked={select.isPicked(game.id)} onPick={select.toggle}
                    part={seriesOf.get(game.id)}
                    cols={listColumns || undefined}
                  />
                );
              })}
              {/* Игр пока мало: пустое место в ряду — приглашение добавить */}
              {look.shown === 'grid' && !groups && canUpload && games.length > 0 && games.length <= 12 && !filtersActive && (
                <button type="button" className="lib-add-tile" onClick={() => openUploadRef.current?.()}>{t.add_game}</button>
              )}
              {/* Сбой загрузки — не «пусто»: приглашение добавить первую игру, когда на сервере их полно, сбивает с толку */}
              {processedGames.length === 0 && games.length === 0 && !filtersActive && (
                gamesError
                  ? <StateView kind="error" title={t.games_error_title} hint={t.games_error_hint} onRetry={() => fetchGames()} retryLabel={t.retry} />
                  : emptyLibrary
              )}
              {/* Поиск по смыслу идёт или ничего не нашёл — это говорит строка над сеткой (одно сообщение вместо двух); нашли, но всё отсеяли фильтры — как обычно */}
              {processedGames.length === 0 && (games.length > 0 || filtersActive) && !gamesError && !words.busy && !(wordsRes && !wordsRes.items.length) && (
                /* Одна строка и действия кнопками в ряд — без тупика: какой из фильтров всё отсеял, вспоминать не надо.
                   Набран только поиск — сбрасывать нечего, кроме него самого. Игра нашлась, но её прячет чип или фильтр — так и говорим:
                   показать найденное можно даром, поэтому платного поиска здесь нет */
                searchQuery.trim() && searchedGames.length > 0 ? (
                  <StateView title={t.found_hidden}>
                    <div className="state-actions"><button type="button" className="btn2 empty-reset" onClick={showFound}>{t.found_show(searchedGames.length)}</button></div>
                  </StateView>
                ) : <StateView title={t.not_found}>
                  <div className="state-actions">
                    {/* Название не нашлось — вторая попытка по смыслу, с ценой. Только когда поиск по смыслу разрешён этому человеку */}
                    {words.shown && searchQuery.trim() && !wordsRes && !words.busy && (
                      <WordsGo words={words} t={t} query={searchQuery.trim()} className="btn2 empty-reset" />
                    )}
                    {filtersActive && (
                      <button type="button" className="btn2 empty-reset" onClick={resetFilters}>{onlySearch ? t.search_clear : t.reset_filters}</button>
                    )}
                  </div>
                </StateView>
              )}
            </div>
            
            {/* Невидимый блок-якорь для Observer'а */}
            <div ref={loaderRef} style={{ height: '20px' }}></div>

            {/* «Показано 8 из 8» говорит то же, что и сетка: строка нужна, пока игры догружаются */}
            {processedGames.length > 0 && shownCount < processedGames.length && (
              <div className="library-info">
                {t.shown(shownCount, processedGames.length)}
              </div>
            )}
            {select.on && <LibrarySelect select={select} owner={owner} lists={allLists} t={t} />}

            {/* Набранное в поиске — ещё и в репликах сцен всех игр. «Скрыть обложки» — полки нет: текст сцен на главной не нужен */}
            {isAuthed && !blurCovers && <LineShelf query={searchQuery} games={games} t={t} onShowAll={(q) => openGallery('scenes', { query: q })} />}
          </>
        )}
      </main>
      </>)}
      
      {/* Общая граница — для того, что грузится сразу (окно игры и прочее: laterView.jsx границы не просит). У каждого окна, чей код
          догружается (вход, библиотека, подбор, настройки), — своя: иначе пока он грузится, React прятал всё в этой границе, и открытое окно игры исчезало */}
      <Suspense fallback={null}>
      {/* Пока неизвестно, кто вошёл, а код входа ещё грузится, шапка библиотеки мелькала на 0,2 с: вместо неё — тёмный экран со знаком */}
      {!prv.locked && !signedIn && !authMode && !gamesError && bootScreen}
      {!prv.locked && authMode && (
        <Suspense fallback={bootScreen}><LoginModal 
          mode={authMode} 
          onSuccess={async () => {
            // Другой человек за тем же браузером: прежнее запомненное (поиск, подборка, вид) ему не показываем
            const was = currentMe();
            forgetEarly();
            await loadMe();
            // Сессия кончилась, вошёл другой человек: кэши страницы (подбор, вишлист, любимые теги) прежнего ему не нужны
            if (was?.id && currentMe()?.id && was.id !== currentMe().id) { forgetPreferences(); window.location.reload(); return; }
            if (currentMe()?.shared || was?.shared) { forgetPreferences(); resetFilters(); setView('home'); }
            setMe(currentMe());
            setAuthMode(null);
            fetchGames();
          }}
          t={t}
          lang={lang}
          onLangChange={changeLang}
        /></Suspense>
      )}
      
      {!prv.locked && libraryTab && (
        <Suspense fallback={null}><LibraryModal
          tab={libraryTab} games={games} t={t} lang={lang}
          onClose={() => setLibraryTab(null)} onOpenGame={handleOpenGameById}
          check={check} onStartCheck={startCheck} onCancelCheck={cancelCheck}
          onChanged={() => fetchGames({ silent: true })}
        /></Suspense>
      )}

      {playing && (
        <GameFrame
          key={playing.url}
          game={playing.game} url={playing.url} origin={playing.origin} t={t} lang={lang}
          holdLoader={!!intro} together={!!playing.together} invite={playing.invite || ''} locked={prv.locked}
          onClose={closeGame} onHandedOff={setHanded}
        />
      )}
      {/* Всё остальное — только пока не заперто (см. выше) */}
      {!prv.locked && (<>
      {joining && isAuthed && !playing && <TogetherView how={joining} t={t} onClose={() => setJoining(null)} onSettings={() => { setJoining(null); setSettingsTab('together'); }} />}
      {invite && isAuthed && !playing && !joining && (
        <TogetherInvite invite={invite} t={t} onClose={dropInvite} onJoin={() => { primeGuestVideo(); setJoining({ room: invite.room }); dropInvite(); }} />
      )}
      {inv.in[0] && isAuthed && !playing && !joining && !invite && (
        <InviteBar invite={inv.in[0]} t={t} onOpen={inviteOpen} onJoin={inviteJoin} onNotNow={(i) => answerInvite(i.id, false)} />
      )}
      {/* «Вместе» стоит под «Позвать» (InviteSheet) и «Открыть на телефоне»: они открываются из него поверх и возвращают в него же.
          Окно игры и «Настройки» — переход в другое место, поэтому «Вместе» при них закрывается. «Присоединиться» — в обработчике
          нажатия: iPhone пускает звук гостя только так */}
      {hubOpen && isAuthed && !playing && (
        <Suspense fallback={null}><TogetherHub t={t} shared={!!me?.shared} owner={owner} here={here} out={inv.out}
          onInvite={(p) => setInviteFor({ person: p })}
          onOpenGame={(id) => { setHubOpen(false); handleOpenGameById(id); }}
          onJoin={(code) => { primeGuestVideo(); setHubOpen(false); setJoining({ code }); }}
          onPhone={() => setPhoneOpen(true)}
          onOthers={() => { setHubOpen(false); setSettingsTab('others'); }}
          onClose={() => setHubOpen(false)} /></Suspense>
      )}
      {handed && !playing && (
        <HandoffAway game={handed.game} device={handed.device} t={t}
          onBack={() => { const g = games.find((x) => x.id === handed.game.id) || handed.game; setHanded(null); resumeGame(g); }}
          onClose={() => setHanded(null)} />
      )}
      {intro && <LaunchIntro key={intro.game.id} from={intro.from} ready={!!playing} onDone={() => setIntro(null)} onCancel={cancelLaunch} />}

      {view === 'gallery' && libGallery && isAuthed && (
        <Suspense fallback={null}>
          <LibraryGallery games={games} t={t} req={libGallery} searchEl={galleryPage ? headerSearch : null} lang={lang} onTab={(k) => { if (k !== 'search') galleryTab.current = k; }}
            onSettings={() => { closeGallery(); setSettingsTab('list'); }} onClose={closeGallery} />
        </Suspense>
      )}
      {pickerOpen && (
        <Suspense fallback={null}><PlayPicker games={onDisk} t={t} lang={lang} startId={pickerStart} onClose={closePicker} onOpenGame={handleOpenGameById} showToast={showToast} hideToast={hideToast} /></Suspense>
      )}

      {settingsTab && isAuthed && (
        <Suspense fallback={null}><SettingsModal
          tab={settingsTab} t={t} lang={lang} onLangChange={changeLang}
          socket={socket} showToast={showToast} onLogout={handleLogout} leaving={leaving} onRestoreTrash={restoreFromTrash}
          onShowKeys={() => setKeysOpen(true)}
          tags={libraryTags}
          // «Проверить всё» живёт в ревизии: из «Задач» ведём туда
          onOpenAudit={() => { setSettingsTab(null); setLibraryTab('audit'); }}
          onLibraryChanged={() => fetchGames({ silent: true })}
          me={me} onMe={refreshMe}
          onClose={() => setSettingsTab(null)} above={!!settingsAbove && settingsAbove === settingsTab}
        /></Suspense>
      )}

      {/* «Клавиши» — после «Настроек»: из них окно открывается кнопкой и должно встать поверх, а не под
          ними. Своя граница Suspense: пока догружается окно, настройки не исчезают */}
      {keysOpen && <Suspense fallback={null}><ShortcutsHelp t={t} onClose={() => setKeysOpen(false)} /></Suspense>}
      {phoneOpen && <Suspense fallback={null}><PhoneLink t={t} onClose={() => setPhoneOpen(false)} /></Suspense>}
      {queueOpen && owner && <Suspense fallback={null}><LookupQueue t={t} notify={showToast} onClose={() => setQueueOpen(false)} /></Suspense>}


      {selectedGame && (
        <GameModal 
          game={selectedGame.game} index={selectedGame.index} initial={selectedGame.initial} from={selectedGame.from}
          onClose={() => setSelectedGame(null)} onUpdateGame={handleUpdateGame}
          t={t} lang={lang}
          showToast={showToast}
          onPatch={patchGame}
          onDelete={handleDeleteGame}
          onShelve={handleShelveGame}
          onRestoreShelf={(key) => restoreFromTrash(key, t.shelf_restored)}
          onShelfMatch={handleShelfMatch}
          onTagClick={(tag) => visitLibrary({ tag })}
          lists={allLists} onListOpen={openList}
          series={seriesOf.get(selectedGame.game.id)} onOpenGame={handleOpenGameById} onSeries={changeSeries}
          onUploadNewVersion={(g) => openUploadRef.current?.({ id: g.id, title: g.displayTitle || g.title })}
          onUploadPatch={(g) => openUploadRef.current?.({ id: g.id, title: g.displayTitle || g.title, mode: 'patch' })}
          onInvite={(g) => setInviteFor({ game: g })}
          onCreator={(name) => { setSelectedGame(null); search(name); }}
        />
      )}
      {inviteFor && isAuthed && (
        <InviteSheet t={t} games={onDisk} game={inviteFor.game} person={inviteFor.person} onClose={() => setInviteFor(null)} onStartTogether={inviteTogether} />
      )}
      </>)}

      </Suspense>

      {jdLink && isAuthed && !prv.locked && <JdLinkPanel key={jdLink} t={t} url={jdLink} onClose={() => setJdLink('')} showToast={showToast} />}

      {/* Окно подтверждения — одно на всю библиотеку (confirm.js): удалить игру, выйти и прочее */}
      <ConfirmHost t={t} />

      <Tip />
      <Coach t={t.feel} />
      {/* Тост назвал бы игру поверх экрана замка */}
      {!prv.locked && <Toast />}
    </div>
  )
}

export default App
