// Простые параметры, которые раньше задавались только в .env: теперь их можно и в «Настройках» (таблица settings,
// открытым текстом — это не секреты). Как у ключей (utils/secrets.js): задан в .env — он главный, в «Настройках» его
// видно, но не поменять. server.js читает сохранённые при старте, маршрут настроек — при сохранении
const OPTIONS = {
    // Дневной потолок кредитов ScraperAPI (services/scraper.js): 30 в день — около 1000 бесплатных в месяц
    scraper_daily_limit: { env: 'SCRAPER_DAILY_LIMIT', type: 'int', min: 1, max: 100000, def: 30 },
    // Свободного места меньше — предупреждение в Telegram (services/telegram.js)
    disk_warn_gb: { env: 'DISK_WARN_GB', type: 'int', min: 1, max: 100000, def: 10 },
    // Копия библиотеки раз в сутки в папку _backups и, если подключено, во второе место (services/backups.js)
    backup_auto: { env: 'BACKUP_AUTO', type: 'bool', def: true },
    // Раз в 6 часов смотреть, не вышла ли новая версия (services/updates.js)
    update_check: { env: 'UPDATE_CHECK', type: 'bool', def: true },
    // Разбор картинок для поиска и ленты (services/gallery.js). PICTURE_PASS — только значение по умолчанию: переключатель
    // в «Настройках» главнее (envDefault), его должно хватать без правки файлов и перезапуска
    picture_analysis: { env: 'PICTURE_PASS', type: 'bool', def: false, envDefault: true },
    // Сколько машины занимает разбор: первый проход большой игры идёт часами, и ноутбук не должен всё это время быть горячим,
    // поэтому по умолчанию тихо. PICTURE_SPEED — тоже только значение по умолчанию
    picture_speed: { env: 'PICTURE_SPEED', type: 'choice', values: ['quiet', 'fast'], def: 'quiet', envDefault: true },
    // Нейросеть сама, без кнопки: пересказ «Ранее в игре» каждому, кто вернулся после перерыва (services/recap.js), и «О чём
    // игра», когда окно игры открыли (services/gameAbout.js). Платит владелец за каждого человека — поэтому только по его согласию
    recap_llm: { env: 'RECAP_LLM', type: 'bool', def: false },
    about_llm: { env: 'ABOUT_LLM', type: 'bool', def: false },
    // «Спросить игру» (services/ask.js): людям — только если владелец разрешил, и не больше ask_daily_cents центов в сутки (UTC) на
    // всех вместе: платит он. Сам владелец спрашивает без потолка, но видит цену
    ask_people: { env: 'ASK_PEOPLE', type: 'bool', def: false },
    ask_daily_cents: { env: 'ASK_DAILY_CENTS', type: 'int', min: 1, max: 100000, def: 20 },
    // «Кто есть кто»: короткие описания людей сами, при первом открытии вкладки (services/peopleNotes.js) — один дешёвый вызов
    // на игру и язык. Платит владелец, поэтому по умолчанию включено только до дневного предела (центы, UTC, на всех вместе)
    people_llm: { env: 'PEOPLE_LLM', type: 'bool', def: true },
    people_daily_cents: { env: 'PEOPLE_DAILY_CENTS', type: 'int', min: 1, max: 100000, def: 10 },
    // «Играть вместе» (routes/together.js, services/stun.js): порт своего STUN по UDP, который браузеры спрашивают «какой у меня
    // адрес» (0 — выключен). В Docker он ещё и опубликован в docker-compose.yml — поэтому там задаётся в .env
    together_stun_port: { env: 'STUN_PORT', type: 'int', min: 0, max: 65535, def: 3478 },
    // 60 кадров вместо 30, когда хозяин и гость в одной сети (не через посредника): плавнее, но вдвое больше работы у хозяина.
    // По умолчанию включено: кадры берутся вместе с кадрами игры, и при 30 игра на экране гостя шла рывками (замер 01.12)
    together_fps60: { env: 'TOGETHER_FPS60', type: 'bool', def: true },
};

const saved = {};

const parse = (o, raw) => {
    if (typeof raw !== 'string' || raw.trim() === '') return undefined;
    if (o.type === 'bool') return !['0', 'false', 'off', 'no'].includes(String(raw).trim().toLowerCase());
    if (o.type === 'choice') { const v = raw.trim().toLowerCase(); return o.values.includes(v) ? v : undefined; }
    const n = Number(raw);
    return Number.isInteger(n) && n >= o.min && n <= o.max ? n : undefined;
};

const option = (name) => {
    const o = OPTIONS[name];
    const env = parse(o, process.env[o.env]);
    return (o.envDefault ? saved[name] ?? env : env ?? saved[name]) ?? o.def;
};

// Что сохранено в «Настройках», без .env; undefined — не трогали
const savedOption = (name) => saved[name];

// Из «Настроек»: проверенное значение или undefined (не годится); null — вернуть по умолчанию. Только проверка:
// в память — setOption, после того как значение записано в базу
const checkOption = (name, raw) => (raw === null ? null : parse(OPTIONS[name], typeof raw === 'boolean' || typeof raw === 'number' ? String(raw) : raw));

function setOption(name, raw) {
    const v = checkOption(name, raw);
    if (v === null) delete saved[name];
    else if (v !== undefined) saved[name] = v;
    return v;
}

// Заново из базы, с нуля: вызывается и после восстановления копии (routes/backup.js) — параметр, строки которого в базе больше
// нет, возвращается к значению по умолчанию, а не остаётся прежним в памяти. Базу не прочитать — оставляем как было
async function loadOptions(db) {
    for (const name of Object.keys(OPTIONS)) {
        let row;
        try { row = await db.get('SELECT value FROM settings WHERE key = ?', [name]); } catch { continue; }
        const v = parse(OPTIONS[name], row?.value);
        if (v !== undefined) saved[name] = v;
        else delete saved[name];
    }
}

// Для «Настроек»: значение, откуда оно и что по умолчанию
const describeOptions = () => Object.fromEntries(Object.entries(OPTIONS).map(([name, o]) => [name, {
    value: option(name), fromEnv: !o.envDefault && parse(o, process.env[o.env]) !== undefined, def: o.def, ...(o.type === 'int' ? { min: o.min, max: o.max } : {}),
}]));

module.exports = { OPTIONS, option, savedOption, checkOption, setOption, loadOptions, describeOptions };
