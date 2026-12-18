// Значки меню одним стилем: тонкая линия, цвет берётся от текста (currentColor),
// поэтому при наведении они золотеют вместе с подписью. Эмодзи так не умеют —
// у каждого свои цвета, и в тёмно-золотой теме они выглядели чужими.
const Icon = ({ children }) => (
  <svg
    viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor"
    strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
  >
    {children}
  </svg>
);

export const IconStats = () => (
  <Icon>
    <path d="M4 20h16" />
    <path d="M7 16v-5" />
    <path d="M12 16V6" />
    <path d="M17 16v-8" />
  </Icon>
);

export const IconAudit = () => (
  <Icon>
    <rect x="5" y="4.5" width="14" height="16" rx="2" />
    <path d="M9 3h6v3H9z" />
    <path d="M9 13l2.2 2.2L15.5 11" />
  </Icon>
);

export const IconLogout = () => (
  <Icon>
    <path d="M14 4H6.5A1.5 1.5 0 0 0 5 5.5v13A1.5 1.5 0 0 0 6.5 20H14" />
    <path d="M11 12h9" />
    <path d="M17 9l3 3-3 3" />
  </Icon>
);

export const IconEdit = () => (
  <Icon>
    <path d="M4 20h4L19 9l-4-4L4 16v4z" />
    <path d="M13.5 6.5l4 4" />
  </Icon>
);

// Бэкап сейвов — скачать к себе, импорт — загрузить обратно
export const IconDownload = () => (
  <Icon>
    <path d="M12 4v11" />
    <path d="M8 11l4 4 4-4" />
    <path d="M4 17v2a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-2" />
  </Icon>
);

export const IconUpload = () => (
  <Icon>
    <path d="M12 15V4" />
    <path d="M8 8l4-4 4 4" />
    <path d="M4 17v2a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-2" />
  </Icon>
);

export const IconTrash = () => (
  <Icon>
    <path d="M4 7h16" />
    <path d="M10 11v6" />
    <path d="M14 11v6" />
    <path d="M6 7l1 12.5A1.5 1.5 0 0 0 8.5 21h7a1.5 1.5 0 0 0 1.5-1.5L18 7" />
    <path d="M9 7V4.5A1.5 1.5 0 0 1 10.5 3h3A1.5 1.5 0 0 1 15 4.5V7" />
  </Icon>
);

export const IconSearch = () => (
  <Icon>
    <circle cx="10.5" cy="10.5" r="6" />
    <path d="M15 15l5 5" />
  </Icon>
);

// Поиск по репликам: облачко реплики — меню размером и линией, как соседи (IconTalk — мелкий значок плиток)
export const IconLines = () => (
  <Icon>
    <path d="M5 5h14v10H10l-4 4v-4H5z" />
  </Icon>
);

// «Найти»: свиток со звёздочкой
export const IconNews = () => (
  <Icon>
    <path d="M5 4.5h10.5a1.5 1.5 0 0 1 1.5 1.5v13.5l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5-2 1.5V6A1.5 1.5 0 0 1 5 4.5z" transform="translate(1 0)" />
    <path d="M9 9h6M9 12.5h4" />
    <path d="M19.5 3.5v3M18 5h3" />
  </Icon>
);

// Проверить обновления: круговая стрелка
export const IconRefresh = () => (
  <Icon>
    <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" />
    <path d="M19.5 4v4h-4" />
  </Icon>
);

// Галерея: картинка с горами
export const IconImage = () => (
  <Icon>
    <rect x="3.5" y="5" width="17" height="14" rx="2" />
    <circle cx="9" cy="10" r="1.6" />
    <path d="M4 17l5-5 4 4 3-3 4 4" />
  </Icon>
);

// Во что поиграть: игральная кость
export const IconDice = () => (
  <Icon>
    <rect x="4" y="4" width="16" height="16" rx="3" />
    <circle cx="9" cy="9" r="1" />
    <circle cx="15" cy="15" r="1" />
    <circle cx="15" cy="9" r="1" />
    <circle cx="9" cy="15" r="1" />
  </Icon>
);

// Telegram: бумажный самолётик
export const IconSend = () => (
  <Icon>
    <path d="M20.5 3.5L3.5 10.5l6.5 2.5 2.5 6.5z" />
    <path d="M20.5 3.5L10 13" />
  </Icon>
);

// История сейвов: часы со стрелкой назад
export const IconHistory = () => (
  <Icon>
    <path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3" />
    <path d="M4.5 4v4h4" />
    <path d="M12 8v4.5l3 1.8" />
  </Icon>
);

// Не начата: пунктирный круг — «ещё не», внутри ▶ — «поиграть»
export const IconNotStarted = () => (
  <Icon>
    <circle cx="12" cy="12" r="8.5" strokeDasharray="3.1 2.6" />
    <path d="M10.3 8.9v6.2l4.9-3.1z" />
  </Icon>
);

// Вышло обновление: стрелка вверх в круге — та же «↑», что у новой версии на карточке
export const IconUpdate = () => (
  <Icon>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 16.2V8" />
    <path d="M8.6 11.3L12 7.9l3.4 3.4" />
  </Icon>
);

// Недавно добавлена: сундук — тот же мимик, что в логотипе («положили в библиотеку»). Не звёздочки-«искры»:
// это значок ИИ-функций, в библиотеке игр он читается чужим
export const IconChest = () => (
  <Icon>
    <path d="M4 10V8.5A2.5 2.5 0 0 1 6.5 6h11A2.5 2.5 0 0 1 20 8.5V10" />
    <rect x="4" y="10" width="16" height="9" rx="1" />
    <path d="M10.5 10v3h3v-3" />
  </Icon>
);

// Сейвы в файл и из файла — дискета со стрелкой: в меню игры их не спутать со скачиванием и загрузкой самой игры
export const IconSaveDown = () => (
  <Icon>
    <path d="M5 4h11l3 3v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1z" />
    <path d="M8 4v4h7V4" />
    <path d="M12 12v5" />
    <path d="M9.5 14.5L12 17l2.5-2.5" />
  </Icon>
);

export const IconSaveUp = () => (
  <Icon>
    <path d="M5 4h11l3 3v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1z" />
    <path d="M8 4v4h7V4" />
    <path d="M12 17v-5" />
    <path d="M9.5 14.5L12 12l2.5 2.5" />
  </Icon>
);

// Патч или мод — кусочек пазла: ложится поверх игры, а не заменяет её
export const IconPatch = () => (
  <Icon>
    <path d="M5 9h3a2 2 0 1 1 4 0h3v3a2 2 0 1 1 0 4v3H5v-3a2 2 0 1 0 0-4z" />
    <path d="M15 9V5h4v4" />
  </Icon>
);

// «На полке»: два тома стоят, третий прислонён — игра в библиотеке, но без файлов
export const IconShelf = () => (
  <Icon>
    <path d="M3 20h18" />
    <rect x="5" y="6" width="3.5" height="14" rx="0.5" />
    <rect x="9.5" y="9" width="3.5" height="11" rx="0.5" />
    <path d="M14.4 20l3.2-9.6h3.2L17.6 20" />
  </Icon>
);

// Прохождение: раскрытая книга
export const IconBook = () => (
  <Icon>
    <path d="M12 6.5c-1.8-1.4-4.6-2-7.5-1.8V18c2.9-.2 5.7.4 7.5 1.8 1.8-1.4 4.6-2 7.5-1.8V4.7c-2.9-.2-5.7.4-7.5 1.8z" />
    <path d="M12 6.5v13.3" />
  </Icon>
);

// Хочу поиграть: звезда. Закрашивается стилем (.on), когда игра в списке
// «Избранное» в меню — сердце тем же контуром, что и остальные пункты
export const IconFavorites = () => (
  <Icon>
    <path d="M12 20s-7-4.3-8.4-9C2.7 7.8 4.7 5 7.6 5c1.8 0 3.3 1 4.4 2.6C13.1 6 14.6 5 16.4 5c2.9 0 4.9 2.8 4 6-1.4 4.7-8.4 9-8.4 9z" />
  </Icon>
);

// Шестерня в исходном рисунке занимает всю клетку 24×24 (от 1 до 23), остальные значки — примерно от 3,5 до 20,5: рядом в
// меню она выглядела крупнее. Уменьшаем её к центру; линию утолщаем на столько же, чтобы толщина была как у соседей
export const IconSettings = () => (
  <Icon>
    <g transform="translate(12 12) scale(0.78) translate(-12 -12)" strokeWidth={1.7 / 0.78}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </g>
  </Icon>
);

// Разделы «Настроек» в списке на телефоне (SettingsModal) — той же линией, что меню. «Корзина» и «Загрузки» — IconTrash и
// IconDownload выше. Ползунки «Общих» — линией меню, а не толще, как IconSliders у кнопок
export const IconTune = () => (
  <Icon>
    <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
    <circle cx="15" cy="7" r="2" />
    <circle cx="9" cy="17" r="2" />
  </Icon>
);

// Пользователи: двое, второй — за плечом первого
export const IconPeople = () => (
  <Icon>
    <circle cx="9" cy="8.5" r="3.2" />
    <path d="M3.5 19.5c.6-3.3 2.7-5.2 5.5-5.2s4.9 1.9 5.5 5.2" />
    <path d="M15.2 5.5a3.2 3.2 0 0 1 0 6.1" />
    <path d="M17 14.6c1.9.6 3.1 2.3 3.5 4.9" />
  </Icon>
);

// Копии: архивный ящик с крышкой и прорезью ручки. Не сундук — сундук значит «недавно добавлена» (IconChest)
export const IconArchive = () => (
  <Icon>
    <rect x="3.5" y="4.5" width="17" height="4.5" rx="1" />
    <path d="M5 9v9.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V9" />
    <path d="M10 13h4" />
  </Icon>
);

// Источники — сайты, откуда берутся данные игр: вилка, «подключено». Глобус читался как «язык» или «интернет вообще»
export const IconPlug = () => (
  <Icon>
    <path d="M9 3.5V8M15 3.5V8" />
    <path d="M6.5 8h11v2.5a5.5 5.5 0 0 1-11 0z" />
    <path d="M12 16v4.5" />
  </Icon>
);

// Перевод: знак иероглифа и латинская A
export const IconTranslate = () => (
  <Icon>
    <path d="M3.5 6h9M8 4v2M6.2 6c.7 2.8 2.4 4.9 5 6.2M10.6 6c-.8 3.4-2.9 5.9-6.3 7.5" />
    <path d="M12.5 20.5l3.8-8.5 3.8 8.5M13.8 17.6h5" />
  </Icon>
);

// Нейросеть: четырёхлучевая искра и малая рядом — так её обозначают везде. Микросхема читалась железом, видеокартой
export const IconSpark = () => (
  <Icon>
    <path d="M10 6.5Q10.9 12.1 16.5 13Q10.9 13.9 10 19.5Q9.1 13.9 3.5 13Q9.1 12.1 10 6.5z" />
    <path d="M17.5 3.5v5M15 6h5" />
  </Icon>
);

export const IconBell = () => (
  <Icon>
    <path d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 2h-14z" />
    <path d="M10 20.5a2 2 0 0 0 4 0" />
  </Icon>
);

// Журнал сервера: лист со строками
export const IconJournal = () => (
  <Icon>
    <rect x="5" y="3.5" width="14" height="17" rx="1.5" />
    <path d="M8.5 8h7M8.5 11.5h7M8.5 15h4.5" />
  </Icon>
);

// О программе: «i» в круге
export const IconInfo = () => (
  <Icon>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 11v5.5" />
    <path d="M12 7.7v.1" />
  </Icon>
);

// Значки категорий и разделов «Настроек» на компьютере (SettingsModal) — той же линией меню, что и выше. Категории: «Вы» — голова
// и плечи, «Приватность» — щит со скважиной, «Библиотека» — три корешка на полке, «Данные игр» — картридж с наклейкой, «Связь» —
// антенна, «Сервер» — две плиты стойки. Знак человека остаётся у «Моего профиля» (PersonMark), у IconPerson — глиф потолще
export const IconYou = () => (
  <Icon>
    <circle cx="12" cy="8" r="3.5" />
    <path d="M5 20c.7-3.7 3.4-5.6 7-5.6s6.3 1.9 7 5.6" />
  </Icon>
);

export const IconShield = () => (
  <Icon>
    <path d="M12 3.5l7 2.6v5.4c0 4.3-2.9 7.7-7 9-4.1-1.3-7-4.7-7-9V6.1z" />
    <circle cx="12" cy="10.6" r="1.6" />
    <path d="M12 12.2v3.2" />
  </Icon>
);

// Не IconShelf («на полке» — прислонённый том) и не IconChest («недавно добавлена»)
// Поиск игр на сайтах («Найти»): шар с меридианом и параллелью. Лупа теперь у поля поиска в шапке
export const IconGlobe = () => (
  <Icon>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M3.5 12h17" />
    <path d="M12 3.5c2.4 2.3 3.6 5.1 3.6 8.5s-1.2 6.2-3.6 8.5c-2.4-2.3-3.6-5.1-3.6-8.5S9.6 5.8 12 3.5z" />
  </Icon>
);

export const IconBooks = () => (
  <Icon>
    <path d="M3.5 20.5h17" />
    <rect x="5" y="6.5" width="4" height="14" rx=".6" />
    <rect x="9" y="3.5" width="4.5" height="17" rx=".6" />
    <rect x="13.5" y="8.5" width="4" height="12" rx=".6" />
    <path d="M9 7h4.5M9 17h4.5" />
  </Icon>
);

export const IconCart = () => (
  <Icon>
    <path d="M6 3.5h12a1 1 0 0 1 1 1V19a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 19V4.5a1 1 0 0 1 1-1z" />
    <rect x="8" y="6.5" width="8" height="6" rx=".8" />
    <path d="M9 17v3.5M12 17v3.5M15 17v3.5" />
  </Icon>
);

export const IconSignal = () => (
  <Icon>
    <circle cx="12" cy="10" r="1.6" />
    <path d="M12 11.6v8.9" />
    <path d="M8.6 6.6a4.8 4.8 0 0 0 0 6.8M15.4 6.6a4.8 4.8 0 0 1 0 6.8" />
    <path d="M5.8 3.8a8.8 8.8 0 0 0 0 12.4M18.2 3.8a8.8 8.8 0 0 1 0 12.4" />
  </Icon>
);

export const IconServer = () => (
  <Icon>
    <rect x="4" y="4" width="16" height="7" rx="1.5" />
    <rect x="4" y="13" width="16" height="7" rx="1.5" />
    <path d="M7.5 7.5h.01M7.5 16.5h.01M11 7.5h5.5M11 16.5h5.5" />
  </Icon>
);

// Разделы: замок с прорезью ключа и глаз — линией меню (глифы IconLock и IconEye толще соседей)
export const IconLockLine = () => (
  <Icon>
    <rect x="5" y="10.5" width="14" height="10" rx="2" />
    <path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3" />
    <path d="M12 14.5v2" />
  </Icon>
);

export const IconEyeLine = () => (
  <Icon>
    <path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12z" />
    <circle cx="12" cy="12" r="3" />
  </Icon>
);

// «Играть вместе» — геймпад. Двое людей здесь не годятся: это уже «Пользователи» (IconPeople)
export const IconPlayTogether = () => (
  <Icon>
    <path d="M7 8h10a4 4 0 0 1 3.9 4.9l-.8 3.4a2.4 2.4 0 0 1-4.2.9L14.5 15h-5l-1.4 2.2a2.4 2.4 0 0 1-4.2-.9l-.8-3.4A4 4 0 0 1 7 8z" />
    <path d="M8 10.5v3M6.5 12h3M15.5 11.5h.01M17.5 12.5h.01" />
  </Icon>
);

// «Задачи»: очередь — три строки разной длины и ▷ у первой, «идёт сейчас». Часы-глиф IconClock жирнее соседей
export const IconQueue = () => (
  <Icon>
    <path d="M4.5 5.5l3.5 2.25-3.5 2.25z" />
    <path d="M11 7.75h8.5" />
    <path d="M4.5 13.5h15" />
    <path d="M4.5 18.5h10" />
  </Icon>
);

export const IconKeyboard = () => (
  <Icon>
    <rect x="2.5" y="6" width="19" height="12" rx="1.5" />
    <path d="M6 9.5h.01M9.3 9.5h.01M12.6 9.5h.01M15.9 9.5h.01M18 9.5h.01M6 12.5h.01M18 12.5h.01M9 15h6" />
  </Icon>
);

// Значки внутри текста и маленьких кнопок: размер — от шрифта (1em), толщина линии — та же, что у
// значков меню. Раньше здесь стояли символы ★ × ‹ › ← ↗ и эмодзи ⏱ ⏳ 📷 🔗: эмодзи цветные и у
// каждой системы свои, а ★ и ✓ рисовал запасной шрифт — другой толщины, чем всё вокруг
const Glyph = ({ children, filled = false }) => (
  <svg
    viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true" focusable="false"
    fill={filled ? 'currentColor' : 'none'} stroke={filled ? 'none' : 'currentColor'}
    strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="glyph"
  >
    {children}
  </svg>
);

export const IconClose = () => <Glyph><path d="M6 6l12 12M18 6L6 18" /></Glyph>;
export const IconChevronLeft = () => <Glyph><path d="M15 5l-7 7 7 7" /></Glyph>;
export const IconChevronRight = () => <Glyph><path d="M9 5l7 7-7 7" /></Glyph>;
export const IconChevronUp = () => <Glyph><path d="M5 15l7-7 7 7" /></Glyph>;
export const IconChevronDown = () => <Glyph><path d="M5 9l7 7 7-7" /></Glyph>;
export const IconMinus = () => <Glyph><path d="M5 12h14" /></Glyph>;
export const IconPlus = () => <Glyph><path d="M12 5v14M5 12h14" /></Glyph>;
export const IconLock = () => <Glyph><rect x="5" y="10.5" width="14" height="10" rx="2" /><path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3" /></Glyph>;
export const IconArrowLeft = () => <Glyph><path d="M19 12H5M11 6l-6 6 6 6" /></Glyph>;
export const IconBan = () => <Glyph><circle cx="12" cy="12" r="8.5" /><path d="M6 6l12 12" /></Glyph>;
export const IconSimilar = () => <Glyph><rect x="4" y="4" width="11" height="11" rx="1.5" /><path d="M9 20h9.5a1.5 1.5 0 0 0 1.5-1.5V9" /></Glyph>;
export const IconTag = () => <Glyph><path d="M4 4h8l8.5 8.5-8 8L4 12z" /><circle cx="8.5" cy="8.5" r="1.25" /></Glyph>;
export const IconGrid = () => <Glyph><path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" /></Glyph>;
export const IconRows = () => <Glyph><path d="M4 5h4v4H4zM11 7h9M4 15h4v4H4zM11 17h9" /></Glyph>;
export const IconArrowRight = () => <Glyph><path d="M5 12h14M13 6l6 6-6 6" /></Glyph>;
export const IconExternal = () => <Glyph><path d="M8 16L16 8M10 8h6v6" /></Glyph>;
export const IconCheck = () => <Glyph><path d="M5 12.5l4.5 4.5L19 7.5" /></Glyph>;
export const IconHeart = () => <Glyph filled><path d="M12 20.5s-7.5-4.6-9-9.6C2 7.4 4.2 4.5 7.3 4.5c2 0 3.6 1.1 4.7 2.8 1.1-1.7 2.7-2.8 4.7-2.8 3.1 0 5.3 2.9 4.3 6.4-1.5 5-9 9.6-9 9.6z" /></Glyph>;
export const IconPin = () => <Glyph><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z" /><circle cx="12" cy="10" r="2.3" /></Glyph>;
export const IconClock = () => <Glyph><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></Glyph>;
// Один человек — герой сейва: голова и плечи той же линией, что «Играть вместе» (IconTogether), только без второго
export const IconPerson = () => <Glyph><circle cx="12" cy="8" r="3.5" /><path d="M5 20c.7-3.7 3.4-5.6 7-5.6s6.3 1.9 7 5.6" /></Glyph>;
export const IconHourglass = () => <Glyph><path d="M7 4h10M7 20h10M8 4c0 4.5 8 5.5 8 8s-8 3.5-8 8M16 4c0 4.5-8 5.5-8 8s8 3.5 8 8" /></Glyph>;
export const IconCamera = () => <Glyph><path d="M4 8h3.5L9 6h6l1.5 2H20v11H4z" /><circle cx="12" cy="13" r="3.5" /></Glyph>;
export const IconPhone = () => <Icon><rect x="7" y="3" width="10" height="18" rx="2" /><path d="M11 18h2" /></Icon>;
// Компьютер — экран на ножке, в одну линию со значком телефона: «Сейчас на компьютере» (HandoffBar)
export const IconMonitor = () => <Icon><rect x="3" y="4.5" width="18" height="12" rx="1.5" /><path d="M9 20h6M12 16.5V20" /></Icon>;
// Ключ: «Как открыть сцену» на закрытой плитке (SceneList, UnlockHint)
export const IconKey = () => <Glyph><circle cx="8" cy="15" r="4" /><path d="M10.8 12.2L19 4M15.5 7.5l2.5 2.5M17.5 5.5l2 2" /></Glyph>;
export const IconLink = () => <Glyph><path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1" /></Glyph>;
export const IconStarSolid = () => <Glyph filled><path d="M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4-4.7-4.4 6.4-.8z" /></Glyph>;
// Оценка звёздами — значками (★ символом рисует запасной шрифт другой толщины); label — что прочтёт экранный диктор
export const StarRow = ({ n, label }) => (
  <span className="star-row" role="img" aria-label={label}>{Array.from({ length: n }, (_, i) => <IconStarSolid key={i} />)}</span>
);
// Глаз, ползунки фильтров и «⋯» — линейные, как остальные: раньше стояли залитые Google Material
export const IconEye = () => <Glyph><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></Glyph>;
export const IconEyeOff = () => <Glyph><path d="M9.5 6a10 10 0 0 1 2.5-.5c6.4 0 10 6.5 10 6.5a17 17 0 0 1-3 3.8M6.2 7.9A17 17 0 0 0 2 12s3.6 6.5 10 6.5c1.5 0 2.8-.3 4-.8M3 3l18 18M10 10a3 3 0 0 0 4 4" /></Glyph>;
// Порядок: две стрелки в разные стороны — «Порядок» в ряду над играми Библиотеки
export const IconSort = () => <Glyph><path d="M7 5v14M3.5 15.5L7 19l3.5-3.5M17 19V5M13.5 8.5L17 5l3.5 3.5" /></Glyph>;
export const IconSliders = () => <Glyph><path d="M4 7h9M17 7h3M4 17h3M11 17h9" /><circle cx="15" cy="7" r="2" /><circle cx="9" cy="17" r="2" /></Glyph>;
export const IconMore = () => <Glyph filled><circle cx="5.5" cy="12" r="1.9" /><circle cx="12" cy="12" r="1.9" /><circle cx="18.5" cy="12" r="1.9" /></Glyph>;
// Вместо текстовых ↑ ▲ ▼: версия обновления и место в таблице (треугольники — залитые, мелкие)
export const IconArrowUpSmall = () => <Glyph><path d="M12 19V5M6 11l6-6 6 6" /></Glyph>;
export const IconTriangleUp = () => <Glyph filled><path d="M12 6l7 11H5z" /></Glyph>;
export const IconTriangleDown = () => <Glyph filled><path d="M12 18L5 7h14z" /></Glyph>;
export const IconPlay = () => <Glyph filled><path d="M8 5.5v13l11-6.5z" /></Glyph>;
// Закладка — «Отложить»; звезда только у оценок
export const IconBookmark = () => <Glyph><path d="M6.5 4h11v16l-5.5-4-5.5 4z" /></Glyph>;
export const IconBookmarkSolid = () => <Glyph filled><path d="M6.5 4h11v16l-5.5-4-5.5 4z" /></Glyph>;
// Свои подборки: карточка и под ней ещё две в стопке
export const IconLists = () => <Glyph><path d="M4.5 4.5h15v7h-15zM4.5 15.5h15M6.5 19.5h11" /></Glyph>;
export const IconHeartLine = () => <Glyph><path d="M12 20.5s-7.5-4.6-9-9.6C2 7.4 4.2 4.5 7.3 4.5c2 0 3.6 1.1 4.7 2.8 1.1-1.7 2.7-2.8 4.7-2.8 3.1 0 5.3 2.9 4.3 6.4-1.5 5-9 9.6-9 9.6z" /></Glyph>;
export const IconPause = () => <Glyph filled><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" /></Glyph>;
export const IconSkip = () => <Glyph filled><path d="M3.5 6v12l8-6zM12.5 6v12l8-6z" /></Glyph>;
export const IconExpand = () => <Glyph><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></Glyph>;
// «Заполнить» плеера сцены: кадр тянется до верхнего и нижнего края экрана
export const IconFillHeight = () => <Glyph><path d="M4 3.5h16M4 20.5h16M12 7v10M8.5 10.5 12 7l3.5 3.5M8.5 13.5 12 17l3.5-3.5" /></Glyph>;
export const IconSound = () => <Glyph><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4zM15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" /></Glyph>;
// Нота — музыка игры в её окне (titleTheme.js); зачёркнутая — выключена
export const IconNote = () => <Glyph><path d="M9 18V5.5l10-2V16M9 18a2.5 2.5 0 1 1-2.5-2.5A2.5 2.5 0 0 1 9 18zM19 16a2.5 2.5 0 1 1-2.5-2.5A2.5 2.5 0 0 1 19 16z" /></Glyph>;
export const IconNoteOff = () => <Glyph><path d="M9 18V5.5l10-2V16M9 18a2.5 2.5 0 1 1-2.5-2.5A2.5 2.5 0 0 1 9 18zM19 16a2.5 2.5 0 1 1-2.5-2.5A2.5 2.5 0 0 1 19 16zM3 3l18 18" /></Glyph>;
export const IconMute = () => <Glyph><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4zM16 9.5l5 5M21 9.5l-5 5" /></Glyph>;
export const IconTalk = () => <Glyph><path d="M5 5h14v10H10l-4 4v-4H5z" /></Glyph>;
export const IconShuffle = () => <Glyph><path d="M4 7h3.5c2.5 0 3.5 1.5 5 5s2.5 5 5 5H20M17 4l3 3-3 3M4 17h3.5c1.3 0 2.2-.4 3-1.3M17 14l3 3-3 3M13.5 8.3c.8-.9 1.7-1.3 3-1.3H20" /></Glyph>;
// Значки плитки галереи: ролик (плёнка — ▶ в галерее значит только «смотреть сцену»), анимация (петля), выбор (развилка)
export const IconFilm = () => <Glyph><rect x="3.5" y="5" width="17" height="14" rx="2" /><path d="M8 5v14M16 5v14M3.5 12H8M16 12h4.5" /></Glyph>;
export const IconLoop = () => <Glyph><path d="M20 12a8 8 0 1 1-2.6-5.9M20 4v5h-5" /></Glyph>;
// Панель просмотра: у каждого действия свой значок, ▶ — только пуск и пауза. Показ — стопка кадров со стрелкой, «Дальше похожие» —
// кадр и стрелка вперёд (рядом стоит «Похожие» со значком двух кадров)
export const IconSlides = () => <Glyph><rect x="3.5" y="6" width="13" height="11" rx="1.5" /><path d="M7 20h6.5M20 8v8" /></Glyph>;
export const IconDrift = () => <Glyph><rect x="3.5" y="7" width="9" height="10" rx="1.5" /><path d="M15.5 12h5M18 9.5l2.5 2.5-2.5 2.5" /></Glyph>;
export const IconFork = () => <Glyph><path d="M12 21v-7M12 14L6.5 5.5M12 14l5.5-8.5M6 10V5h5M18 10V5h-5" /></Glyph>;

// Вид списка игр — одни и те же значки контуром в библиотеке (LibraryLook) и в «Найти»: сетка, крупно, список, стена.
// Раньше у библиотеки был свой залитый набор, и «Сетка» с «Списком» там и тут выглядели по-разному
export const IconFeat = () => <Glyph><path d="M4 5h7v6H4zM14 6h6M14 9.5h4M4 13h7v6H4zM14 14h6M14 17.5h4" /></Glyph>;
export const IconWall = () => <Glyph><path d="M4 4h16v16H4zM9.3 4v16M14.7 4v16M4 9.3h16M4 14.7h16" /></Glyph>;
const VIEW_ICONS = { grid: IconGrid, feat: IconFeat, list: IconRows, wall: IconWall };
export const IconView = ({ name }) => {
  const Shown = VIEW_ICONS[name] || IconGrid;
  return <Shown />;
};

// Значки «Пути» и перемотки («Моменты»): сцена, бой, выбор, концовка, «вернулись назад», «вышли из игры». Раньше
// каждая вкладка рисовала их у себя, одни и те же дважды
export const IconScene = () => <Glyph><path d="M4 6h16v12H4z" /><path d="M10 9.5l4.5 2.5-4.5 2.5z" /></Glyph>;
export const IconBattle = () => <Glyph><path d="M5 19L19 5M14 5h5v5M5 5l14 14M5 14v5h5" /></Glyph>;
export const IconChoice = () => <Glyph><path d="M12 21v-6M12 15L6 9V4M12 15l6-6V4" /></Glyph>;
export const IconEnding = () => <Glyph><path d="M6 21V4M6 5h12l-3 4 3 4H6" /></Glyph>;
export const IconBack = () => <Glyph><path d="M9 14L4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" /></Glyph>;
export const IconExit = () => <Glyph><path d="M14 4h5v16h-5" /><path d="M10 16l4-4-4-4M14 12H4" /></Glyph>;
// Скопировать (код игры в окне игры)
export const IconCopy = () => <Glyph><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V6a2 2 0 0 1 2-2h8" /></Glyph>;

// «Играть вместе»: двое рядом — кнопка в окне игры, панель хозяина, приглашение (TogetherPanel, TogetherInvite)
export const IconTogether = () => <Glyph><circle cx="8.5" cy="8.5" r="3" /><circle cx="16.5" cy="10" r="2.5" /><path d="M3 19c.6-3 2.8-4.6 5.5-4.6S13.4 16 14 19M15 14.6a5 5 0 0 1 1.5-.2c2.3 0 4 1.4 4.5 4" /></Glyph>;
// Геймпад: экранные кнопки гостя «Играть вместе» (TogetherView)
export const IconPad = () => <Glyph><path d="M7 8h10a4 4 0 0 1 3.9 4.9l-.8 3.4a2.4 2.4 0 0 1-4.2.9L14.5 15h-5l-1.4 2.2a2.4 2.4 0 0 1-4.2-.9l-.8-3.4A4 4 0 0 1 7 8z" /><path d="M8 10.5v3M6.5 12h3M15.5 11.5h.01M17.5 12.5h.01" /></Glyph>;

// Вкладка «Моменты»: волшебная палочка — точка «перед читом» (как wand в rpg-fixes), две стрелки назад — «Перемотка», дискета — «Сейвы игры»,
// квадрат с галочкой — режим «Выбрать», звезда линией — «Мои моменты»
export const IconWand = () => <Glyph><path d="M4 20L15 9" /><path d="M15 3v3M18.5 5.5l-2 2M21 9h-3M18.5 12.5l-2-2" /></Glyph>;
export const IconRewind = () => <Glyph><path d="M11 6l-7 6 7 6zM20 6l-7 6 7 6z" /></Glyph>;
export const IconSave = () => <Glyph><path d="M5 4h11l3 3v13H5z" /><path d="M8 4v5h7V4M8 20v-6h8v6" /></Glyph>;
export const IconSelect = () => <Glyph><rect x="4" y="4" width="16" height="16" rx="2.5" /><path d="M8 12l3 3 5-6" /></Glyph>;
export const IconStarLine = () => <Glyph><path d="M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4-4.7-4.4 6.4-.8z" /></Glyph>;

// «Вкус ленты» в настройках: сердце в рамке кадра
export const IconTasteFrame = () => (
  <Icon>
    <rect x="3.5" y="4.5" width="17" height="15" rx="1.5" />
    <path d="M12 16.5s-4-2.4-4.8-5c-.5-1.8.7-3.3 2.3-3.3 1.1 0 1.9.6 2.5 1.5.6-.9 1.4-1.5 2.5-1.5 1.6 0 2.8 1.5 2.3 3.3-.8 2.6-4.8 5-4.8 5z" />
  </Icon>
);
