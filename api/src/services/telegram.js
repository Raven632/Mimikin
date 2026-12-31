const fs = require('fs');
const { secret } = require('../utils/secrets.js');
const { option } = require('../utils/options.js');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { shownTitle } = require('../utils/title.js');
const { getIo } = require('../utils/cache.js');

// Сообщения библиотеки в Telegram. Бот — свой: его создают в @BotFather, токен — в .env
// (TELEGRAM_BOT_TOKEN). Чат привязывается из библиотеки: пункт меню «Telegram» даёт ссылку
// t.me/<бот>?start=<код>, человек жмёт «Start» — и сервер узнаёт его чат по этому коду.
// Бот — ещё и пульт: ссылка на файл из привязанного чата — «Загрузить» через MyJDownloader. Чужие чаты бот не слушает.
//
// Без спама: всё, кроме проблем, —
// беззвучно; загрузка — только если за ней никто не следит; копия базы — не чаще раза в сутки и
// только если что-то изменилось; одна и та же проблема — не чаще раза в сутки; всего — не больше
// 10 сообщений в час. Какие виды присылать — выбирается в том же окне
const API = 'https://api.telegram.org';
const HOUR = 3600e3;
// Цикл чтения чата повторяет запрос сам; обрыв, таймаут и 5xx в «Ошибки» журнала попадают, только если не проходят дольше этого
const POLL_QUIET_MS = 10 * 60e3;
const MB = 1024 * 1024;
const GB = 1024 * MB;
// Telegram принимает файл до 50 МБ. Копия больше 49 МБ уходит кусками по 45 МБ (не больше 20 — это 900 МБ; дальше копию стоит
// скачать из меню). Куски — просто срезы одного файла: имя.part1, имя.part2, … склеиваются подряд (cat, copy /b); от 10 частей номера с нулём
// (part01), чтобы по алфавиту порядок не ломался
const LIMIT_BYTES = 49 * MB;
const PART_BYTES = 45 * MB;
const MAX_PARTS = 20;

function partsOf(size, name, part = PART_BYTES) {
    const n = Math.ceil(size / part);
    const width = String(n).length;
    return Array.from({ length: n }, (_, i) => ({ name: `${name}.part${String(i + 1).padStart(width, '0')}`, start: i * part, end: Math.min(size, (i + 1) * part) }));
}

const SERVER_BACK_MS = 30 * 60e3; // простой короче — не сообщаем (см. serverBack)
const KINDS = ['uploads', 'backup', 'problems'];
const PER_HOUR = 10;
const LINK_TTL = 10 * 60e3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const jobs = require('./jobs.js');

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const link = (text, url) => (url ? `<a href="${esc(url)}">${esc(text)}</a>` : esc(text));

// Адреса библиотеки в сообщениях: до 5 разных http(s) через пробел. С одним старым значением работает как раньше;
// непохожее на адрес или не разбираемое new URL (порт 99999, «http://[») выбрасываем: libraryLine берёт host из URL и
// не должен падать, — а повторы (с «/» и без) считаем одним адресом
const libraryList = (raw) => [...new Set(String(raw ?? '').split(/\s+/)
    .filter((u) => /^https?:\/\/[^\s"<>]+$/.test(u) && URL.canParse(u))
    .map((u) => u.replace(/\/+$/, '') + '/'))].slice(0, 5);
// Почему не вышла загрузка или скачивание: у русского сервер уже написал сам, у других — по коду; код незнакомый — без русского
const uploadWhy = (t, { reason, params, error }) => {
    if (!t.upload_why) return error || '';
    const why = t.upload_why[reason] || t.upload_why.other;
    return typeof why === 'function' ? why(params || {}) : why;
};

const TEXT = {
    ru: {
        added: (title) => `Игра добавлена: <b>${esc(title)}</b>`,
        same: (title) => `Такая игра уже есть в библиотеке, заново не распаковывали: <b>${esc(title)}</b>`,
        updated: (title, version) => `Игра обновлена: <b>${esc(title)}</b>${version ? ` — версия ${esc(version)}` : ''}`,
        patched: (title) => `Патч установлен: <b>${esc(title)}</b>`,
        unshelved: (title, version) => `Игра вернулась с полки: <b>${esc(title)}</b>${version ? ` — версия ${esc(version)}` : ''}`,
        upload_error: (name, error) => `Загрузка «${esc(name)}» не удалась: ${esc(error)}`,
        upload_password: (name) => `Архив «${esc(name)}» под паролем — введите пароль в библиотеке`,
        upload_space: (name, need, free) => `Архиву «${esc(name)}» не хватило места на распаковку: нужно ${need}, свободно ${free}. Архив сохранён — освободите место и нажмите «Ещё раз» в библиотеке`,
        backup: (games, saves, size) => `Копия библиотеки: игр — ${games}, сейвы — у ${saves}. ${size}`,
        backup_locked: ' Архив под паролем из BACKUP_PASSWORD.',
        backup_failed: (error) => `Копия библиотеки не отправлена: ${esc(error)}`,
        backup_big: (size) => `Копия библиотеки весит ${size}, а Telegram принимает до 50 МБ. Скачайте её из меню библиотеки`,
        backup_parts: (name, n) => ` Копия не влезла в одно сообщение и пришла ${n} частями. Сложите их по порядку: <code>cat ${esc(name)}.part* &gt; ${esc(name)}</code> (Linux, macOS) или <code>copy /b ${esc(name)}.part* ${esc(name)}</code> (Windows)`,
        backup_part: (i, n) => `Часть ${i} из ${n}`,
        check_failed: (name, why) => `Проверка копии «${esc(name)}» не прошла: ${esc(({ archive: 'архив не открывается', password: 'пароль копий не подходит', 'no-db': 'в архиве нет базы', integrity: 'база в копии повреждена', 'no-tables': 'в базе нет нужных таблиц', secrets: 'в копии остались пароли или ключ входа', gone: 'файла копии нет', error: 'проверить не удалось' })[why] || why)}. Откройте «Настройки → Копии»`,
        place_failed: (why) => `Копия сделана, но во второе место не записана: ${esc(({ 'not-mounted': 'диск не подключён', 'missing-mark': 'диск не на месте (в папке нет метки библиотеки)', 'foreign-mark': 'в папке копии другой библиотеки', 'not-writable': 'нет записи в папку', 'no-space': 'не хватает места', 'needs-password': 'нужен пароль копий', mismatch: 'записанный файл не совпал с исходным', error: 'запись не удалась' })[why] || why)}. Откройте «Настройки → Копии»`,
        disk_low: (free, games) => `На диске библиотеки осталось ${free}${games ? ` — примерно на ${games} игр` : ''}`,
        server_back: (dur) => `Сервер вернулся через ${dur}. Прошлый запуск оборвался без нормальной остановки.`,
        deploy_wait: (sha, what, dur) => `Обновление ${sha} ждёт: ${what}. Поставится само не позже чем через ${dur}, или нажмите «Установить сейчас» в библиотеке.`,
        deploy_busy: { play: 'идёт игра', together: 'открыта комната «Играть вместе»', unpack: 'идёт распаковка', translate: 'идёт перевод' },
        game_crash: (name, device, title, why) => `<b>${esc(name)}</b> (${esc(device)}): игра «${esc(title)}» остановилась${why ? `: ${esc(why)}` : ''}`,
        game_unreachable: (name, device, origin) => `<b>${esc(name)}</b> (${esc(device)}): игры не открываются, не ответил адрес ${esc(origin || 'игр')}`,
        linked: (list) => `Библиотека подключена. Буду присылать: ${list}. Что присылать — в меню библиотеки, пункт «Telegram».`,
        test: 'Проверка связи — всё работает.',
        kinds: {
            uploads: 'готовые загрузки, если страница закрыта',
            backup: 'копию базы и сейвов раз в день, если что-то изменилось', problems: 'проблемы сервера',
        },
        open: 'Открыть библиотеку',
        units: ['МБ', 'ГБ'],
        time: ['ч', 'мин'],
        bot_help: 'Пришлите ссылку на файл с игрой (mega, gofile, pixeldrain…) — и я скачаю её в библиотеку через MyJDownloader.',
        dl_started: (title) => `Качаю: <b>${esc(title)}</b>. Скажу, когда игра будет в библиотеке.`,
        dl_already: (title) => `Уже качаю: <b>${esc(title)}</b>.`,
        dl_off: 'MyJDownloader не подключён — «Настройки → Загрузки» в библиотеке.',
        dl_site: 'Качаю по ссылке на файл — mega, gofile, pixeldrain и похожие файлообменники.',
        dl_failed: (error) => `Не получилось: ${esc(error)}`,
        dl_captcha: (title, site) => `<b>${esc(title)}</b>: ${esc(site)} просит капчу — решите её в MyJDownloader, жду 10 минут.`,
        dl_stopped: (title, why) => `<b>${esc(title)}</b>: ${why}`,
        dl_why: {
            none: 'по ссылке нет архива игры для ПК — выберите файл в JDownloader сами',
            empty: 'JDownloader не нашёл по ссылке ни одного файла',
            volumes: 'игра выложена частями — выберите файлы в JDownloader сами',
            captcha: 'капчу не решили за 10 минут — пришлите ссылку ещё раз',
            stale: 'сервер перезапускался — пришлите ссылку ещё раз',
        },
        dl_space: (need, free) => `не скачиваю — на сервере мало места: архив и игра займут около ${need}, свободно ${free}. Освободите место и нажмите «Повторить» в библиотеке или «Скачать всё равно»`,
    },
    en: {
        added: (title) => `Game added: <b>${esc(title)}</b>`,
        same: (title) => `This game is already in the library, not unpacked again: <b>${esc(title)}</b>`,
        updated: (title, version) => `Game updated: <b>${esc(title)}</b>${version ? ` — version ${esc(version)}` : ''}`,
        patched: (title) => `Patch installed: <b>${esc(title)}</b>`,
        unshelved: (title, version) => `Game back from the shelf: <b>${esc(title)}</b>${version ? ` — version ${esc(version)}` : ''}`,
        // Причина кодом (services/uploads.js): по-русски её текст уже готов, здесь — другим языкам
        upload_why: {
            // rgss — на сервере установлено ядро для XP / VX / VX Ace (services/uploads.js): тогда список того, что запускаем, длиннее
            'other-engine': ({ engine, rgss }) => `the game is made with ${new Intl.ListFormat('en', { type: 'disjunction' }).format(engine)}; Mimikin ${rgss ? 'runs RPG Maker MV, MZ, VX Ace, VX and XP games' : 'only runs RPG Maker MV and MZ games'}`,
            'rgss-core': 'RPG Maker VX Ace, VX and XP games do not run here yet: their engine is not installed',
            'rgss-incomplete': 'the archive holds part of an RPG Maker VX Ace, VX or XP game (a translation or patch): there is no Game.ini or scripts file',
            'no-game': 'no game in the archive: there is no www folder and no index.html',
            'no-game-nested': 'no game in the archive or the archives inside it: there is no www folder and no index.html',
            'inbox-move': 'the archive stayed on the server: it cannot be moved to _inbox/_failed',
            'archive-bad': 'the file does not open as an archive: it is damaged or not an archive at all',
            'archive-broken': '7-Zip found errors in the data, the archive is damaged. Check your copy and upload it again',
            'archive-volumes': 'the archive comes in several parts. Pack the game into one archive',
            'archive-link': 'the archive links to files outside the game, so it is not unpacked',
            'archive-path': 'the archive has paths pointing outside its folder ("../"), so it is not unpacked',
            'archive-empty': 'the archive is empty',
            'archive-incomplete': 'the archive on the server is incomplete. Upload it again',
            'archive-tool': ({ detail }) => `7-Zip could not unpack it: ${detail}`,
            'tool-missing': ({ detail }) => `7-Zip did not start: ${detail}`,
            'patch-program': ({ file }) => `the archive holds a patcher program (“${file}”), not game files. Run it on a Windows computer`,
            'patch-unknown': 'cannot tell where the patch goes: the archive has neither files of this game nor engine folders (data, js, img, audio)',
            other: 'see the server log for details',
        },
        upload_error: (name, error) => `Upload of “${esc(name)}” failed: ${esc(error)}`,
        upload_password: (name) => `“${esc(name)}” is password-protected — enter the password in the library`,
        upload_space: (name, need, free) => `There was not enough space to unpack “${esc(name)}”: it needs ${need}, ${free} is free. The archive is kept — free up space and press “Try again” in the library`,
        backup: (games, saves, size) => `Library backup: ${games} games, saves of ${saves}. ${size}`,
        backup_locked: ' The archive is locked with BACKUP_PASSWORD.',
        backup_failed: (error) => `The library backup was not sent: ${esc(error)}`,
        backup_big: (size) => `The library backup is ${size}, and Telegram takes up to 50 MB. Download it from the library menu`,
        backup_parts: (name, n) => ` The backup did not fit one message and came in ${n} parts. Join them in order: <code>cat ${esc(name)}.part* &gt; ${esc(name)}</code> (Linux, macOS) or <code>copy /b ${esc(name)}.part* ${esc(name)}</code> (Windows)`,
        backup_part: (i, n) => `Part ${i} of ${n}`,
        check_failed: (name, why) => `Check of the backup "${esc(name)}" failed: ${esc(({ archive: 'the archive does not open', password: 'the backup password does not fit', 'no-db': 'there is no database in the archive', integrity: 'the database in the backup is damaged', 'no-tables': 'the database lacks the needed tables', secrets: 'the backup still holds passwords or the login key', gone: 'the backup file is gone', error: 'the check could not run' })[why] || why)}. Open Settings > Backups`,
        place_failed: (why) => `The backup was made but not written to the second place: ${esc(({ 'not-mounted': 'the disk is not connected', 'missing-mark': 'the disk is not in place (no library mark in the folder)', 'foreign-mark': 'the folder holds backups of another library', 'not-writable': 'the folder cannot be written to', 'no-space': 'not enough free space', 'needs-password': 'a backup password is needed', mismatch: 'the written file did not match the original', error: 'the write failed' })[why] || why)}. Open Settings > Backups`,
        disk_low: (free, games) => `${free} left on the library disk${games ? ` — about ${games} games` : ''}`,
        server_back: (dur) => `The server is back after ${dur}. The previous run was cut off without a normal stop.`,
        deploy_wait: (sha, what, dur) => `The update ${sha} is waiting: ${what}. It installs by itself within ${dur}, or press «Install now» in the library.`,
        deploy_busy: { play: 'a game is being played', together: 'a Play together room is open', unpack: 'an archive is being unpacked', translate: 'a translation is running' },
        game_crash: (name, device, title, why) => `<b>${esc(name)}</b> (${esc(device)}): the game “${esc(title)}” stopped${why ? `: ${esc(why)}` : ''}`,
        game_unreachable: (name, device, origin) => `<b>${esc(name)}</b> (${esc(device)}): games do not open, no answer from ${esc(origin || 'the games address')}`,
        linked: (list) => `The library is connected. I will send: ${list}. What to send — in the library menu, “Telegram”.`,
        test: 'Connection check — everything works.',
        kinds: {
            uploads: 'finished uploads when the page is closed',
            backup: 'a backup of the database and saves once a day, if something changed', problems: 'server problems',
        },
        open: 'Open the library',
        units: ['MB', 'GB'],
        time: ['h', 'min'],
        bot_help: 'Send me a link to a game file (mega, gofile, pixeldrain…) and I will download it into the library through MyJDownloader.',
        dl_started: (title) => `Downloading: <b>${esc(title)}</b>. I will tell you when it is in the library.`,
        dl_already: (title) => `Already downloading: <b>${esc(title)}</b>.`,
        dl_off: 'MyJDownloader is not connected — Settings → Downloads in the library.',
        dl_site: 'I download from a file link — mega, gofile, pixeldrain and similar file hosts.',
        dl_failed: (error) => `It did not work: ${esc(error)}`,
        dl_captcha: (title, site) => `<b>${esc(title)}</b>: ${esc(site)} asks for a captcha — solve it in MyJDownloader, I wait 10 minutes.`,
        dl_stopped: (title, why) => `<b>${esc(title)}</b>: ${why}`,
        dl_why: {
            none: 'there is no PC archive of the game behind the link — pick the file in JDownloader yourself',
            empty: 'JDownloader found no files behind the link',
            volumes: 'the game is posted in parts — pick the files in JDownloader yourself',
            captcha: 'the captcha was not solved in 10 minutes — send the link again',
            stale: 'the server restarted — send the link again',
        },
        dl_space: (need, free) => `not downloading — the server is low on space: the archive and the game need about ${need}, ${free} is free. Free up space and press “Retry” in the library, or “Download anyway”`,
    },
    de: {
        added: (title) => `Spiel hinzugefügt: <b>${esc(title)}</b>`,
        same: (title) => `Dieses Spiel ist schon in der Bibliothek, nicht erneut entpackt: <b>${esc(title)}</b>`,
        updated: (title, version) => `Spiel aktualisiert: <b>${esc(title)}</b>${version ? ` — Version ${esc(version)}` : ''}`,
        patched: (title) => `Patch installiert: <b>${esc(title)}</b>`,
        unshelved: (title, version) => `Spiel zurück aus dem Regal: <b>${esc(title)}</b>${version ? ` — Version ${esc(version)}` : ''}`,
        upload_why: {
            'other-engine': ({ engine, rgss }) => `das Spiel wurde mit ${new Intl.ListFormat('de', { type: 'disjunction' }).format(engine)} erstellt; Mimikin startet ${rgss ? 'Spiele aus RPG Maker MV, MZ, VX Ace, VX und XP' : 'nur Spiele aus RPG Maker MV und MZ'}`,
            'rgss-core': 'Spiele aus RPG Maker VX Ace, VX und XP laufen hier noch nicht: die Engine dafür ist nicht installiert',
            'rgss-incomplete': 'im Archiv liegt nur ein Teil eines Spiels aus RPG Maker VX Ace, VX oder XP (Übersetzung oder Patch): Game.ini oder die Skriptdatei fehlt',
            'no-game': 'im Archiv ist kein Spiel: weder ein Ordner www noch eine index.html',
            'no-game-nested': 'weder im Archiv noch in den Archiven darin ist ein Spiel: kein Ordner www und keine index.html',
            'inbox-move': 'das Archiv bleibt auf dem Server: es lässt sich nicht nach _inbox/_failed verschieben',
            'archive-bad': 'die Datei lässt sich nicht als Archiv öffnen: Sie ist beschädigt oder gar kein Archiv',
            'archive-broken': '7-Zip hat Fehler in den Daten gefunden, das Archiv ist beschädigt. Prüfe deine Kopie und lade sie erneut hoch',
            'archive-volumes': 'das Archiv besteht aus mehreren Teilen. Packe das Spiel in ein einziges Archiv',
            'archive-link': 'das Archiv verweist auf Dateien außerhalb des Spiels und wird deshalb nicht entpackt',
            'archive-path': 'das Archiv enthält Pfade aus seinem Ordner heraus („../“) und wird deshalb nicht entpackt',
            'archive-empty': 'das Archiv ist leer',
            'archive-incomplete': 'das Archiv auf dem Server ist unvollständig. Lade es erneut hoch',
            'archive-tool': ({ detail }) => `7-Zip konnte es nicht entpacken: ${detail}`,
            'tool-missing': ({ detail }) => `7-Zip ist nicht gestartet: ${detail}`,
            'patch-program': ({ file }) => `im Archiv liegt ein Patch-Programm („${file}“), keine Spieldateien. Es läuft auf einem Windows-Rechner`,
            'patch-unknown': 'unklar, wohin der Patch gehört: Im Archiv sind weder Dateien dieses Spiels noch Engine-Ordner (data, js, img, audio)',
            other: 'Details stehen im Serverprotokoll',
        },
        upload_error: (name, error) => `Hochladen von „${esc(name)}“ fehlgeschlagen: ${esc(error)}`,
        upload_password: (name) => `„${esc(name)}“ ist passwortgeschützt — Passwort in der Bibliothek eingeben`,
        upload_space: (name, need, free) => `Für „${esc(name)}“ war beim Entpacken nicht genug Platz: nötig sind ${need}, frei sind ${free}. Das Archiv bleibt erhalten — mach Platz frei und drück in der Bibliothek „Erneut versuchen“`,
        backup: (games, saves, size) => `Sicherung der Bibliothek: ${games} Spiele, Spielstände von ${saves}. ${size}`,
        backup_locked: ' Das Archiv ist mit BACKUP_PASSWORD verschlüsselt.',
        backup_failed: (error) => `Die Sicherung wurde nicht gesendet: ${esc(error)}`,
        backup_big: (size) => `Die Sicherung ist ${size} groß, Telegram nimmt bis 50 MB. Lade sie im Menü der Bibliothek herunter`,
        backup_parts: (name, n) => ` Die Sicherung passte nicht in eine Nachricht und kam in ${n} Teilen. Setze sie der Reihe nach zusammen: <code>cat ${esc(name)}.part* &gt; ${esc(name)}</code> (Linux, macOS) oder <code>copy /b ${esc(name)}.part* ${esc(name)}</code> (Windows)`,
        backup_part: (i, n) => `Teil ${i} von ${n}`,
        check_failed: (name, why) => `Die Prüfung der Sicherung „${esc(name)}“ ist fehlgeschlagen: ${esc(({ archive: 'das Archiv lässt sich nicht öffnen', password: 'das Sicherungspasswort passt nicht', 'no-db': 'im Archiv ist keine Datenbank', integrity: 'die Datenbank in der Sicherung ist beschädigt', 'no-tables': 'der Datenbank fehlen nötige Tabellen', secrets: 'in der Sicherung stehen noch Passwörter oder der Anmeldeschlüssel', gone: 'die Sicherungsdatei fehlt', error: 'die Prüfung ließ sich nicht ausführen' })[why] || why)}. Öffne Einstellungen > Sicherungen`,
        place_failed: (why) => `Die Sicherung ist fertig, aber nicht an den zweiten Ort geschrieben: ${esc(({ 'not-mounted': 'der Datenträger ist nicht verbunden', 'missing-mark': 'der Datenträger ist nicht am Platz (im Ordner fehlt die Marke der Bibliothek)', 'foreign-mark': 'im Ordner liegen Sicherungen einer anderen Bibliothek', 'not-writable': 'in den Ordner kann nicht geschrieben werden', 'no-space': 'nicht genug freier Platz', 'needs-password': 'ein Sicherungspasswort wird gebraucht', mismatch: 'die geschriebene Datei stimmte nicht mit dem Original überein', error: 'das Schreiben ist fehlgeschlagen' })[why] || why)}. Öffne Einstellungen > Sicherungen`,
        disk_low: (free, games) => `Auf der Platte der Bibliothek sind noch ${free} frei${games ? ` — etwa für ${games} Spiele` : ''}`,
        server_back: (dur) => `Der Server ist nach ${dur} wieder da. Der letzte Start wurde ohne normales Beenden abgebrochen.`,
        deploy_wait: (sha, what, dur) => `Das Update ${sha} wartet: ${what}. Es wird spätestens in ${dur} von selbst installiert, oder drücke in der Bibliothek «Jetzt installieren».`,
        deploy_busy: { play: 'ein Spiel läuft', together: 'ein Raum von «Zusammen spielen» ist offen', unpack: 'ein Archiv wird entpackt', translate: 'eine Übersetzung läuft' },
        game_crash: (name, device, title, why) => `<b>${esc(name)}</b> (${esc(device)}): das Spiel „${esc(title)}“ wurde angehalten${why ? `: ${esc(why)}` : ''}`,
        game_unreachable: (name, device, origin) => `<b>${esc(name)}</b> (${esc(device)}): Spiele lassen sich nicht öffnen, keine Antwort von ${esc(origin || 'der Spieleadresse')}`,
        linked: (list) => `Die Bibliothek ist verbunden. Ich schicke: ${list}. Was geschickt wird — im Menü der Bibliothek, „Telegram“.`,
        test: 'Verbindungstest — alles funktioniert.',
        kinds: {
            uploads: 'fertige Uploads, wenn die Seite zu ist',
            backup: 'einmal am Tag eine Sicherung von Datenbank und Spielständen, wenn sich etwas geändert hat', problems: 'Serverprobleme',
        },
        open: 'Bibliothek öffnen',
        units: ['MB', 'GB'],
        time: ['Std', 'Min'],
        bot_help: 'Schick mir einen Link zu einer Spieldatei (mega, gofile, pixeldrain…) und ich lade sie über MyJDownloader in die Bibliothek.',
        dl_started: (title) => `Lade herunter: <b>${esc(title)}</b>. Ich sage Bescheid, wenn es in der Bibliothek ist.`,
        dl_already: (title) => `Lade schon: <b>${esc(title)}</b>.`,
        dl_off: 'MyJDownloader ist nicht verbunden — Einstellungen → Downloads in der Bibliothek.',
        dl_site: 'Ich lade über einen Dateilink — mega, gofile, pixeldrain und ähnliche Hoster.',
        dl_failed: (error) => `Hat nicht geklappt: ${esc(error)}`,
        dl_captcha: (title, site) => `<b>${esc(title)}</b>: ${esc(site)} will ein Captcha — löse es in MyJDownloader, ich warte 10 Minuten.`,
        dl_stopped: (title, why) => `<b>${esc(title)}</b>: ${why}`,
        dl_why: {
            none: 'unter dem Link gibt es kein PC-Archiv des Spiels — wähle die Datei in JDownloader selbst',
            empty: 'JDownloader hat unter dem Link keine Datei gefunden',
            volumes: 'das Spiel ist in Teilen hochgeladen — wähle die Dateien in JDownloader selbst',
            captcha: 'das Captcha wurde nicht in 10 Minuten gelöst — schick den Link noch einmal',
            stale: 'der Server wurde neu gestartet — schick den Link noch einmal',
        },
        dl_space: (need, free) => `ich lade nicht herunter — auf dem Server ist wenig Platz: Archiv und Spiel brauchen etwa ${need}, frei sind ${free}. Mach Platz frei und drück in der Bibliothek „Erneut versuchen“ oder „Trotzdem herunterladen“`,
    },
};

class TelegramService {
    constructor() {
        this.tokenOverride = null;   // тесты подставляют свой
        this.envChat = process.env.TELEGRAM_CHAT_ID || '';
        this.fetch = (...args) => fetch(...args);
        this.db = null;
        this.buildBackup = null;
        this.forTelegram = null;
        this.limitBytes = LIMIT_BYTES; // тесты уменьшают, чтобы не делать файл в 50 МБ
        this.partBytes = PART_BYTES;
        this.tmpDir = '';
        this.gamesDir = '';
        this.savesDir = '';
        this.pending = null;          // { code, expires } — ждём «/start <код>»
        this.offset = 0;
        this.polling = false;
        this.botName = '';
        this.sent = [];               // когда отправлены сообщения за последний час
        this.queue = Promise.resolve();
        this.gapMs = 1100;            // Telegram просит не чаще сообщения в секунду в один чат
        this.retryMs = 3000;          // пауза перед повтором отправки после обрыва, таймаута или 5xx (два повтора, не больше)
        this.pollFailSince = 0;       // с какого времени чтение чата не проходит подряд
        this.download = null;         // ({ url }) → { title } — «Загрузить» (services/downloads.js)
        this.pollError = '';
    }

    setDependencies({ db, buildBackup, forTelegram, tmpDir, gamesDir, savesDir, download }) {
        Object.assign(this, { db, buildBackup, tmpDir, gamesDir, savesDir });
        // Файл копии из списка (services/backups.js); без него — собираем сами
        if (forTelegram) this.forTelegram = forTelegram;
        if (download) this.download = download;
    }

    sql() { return this.db.get(); }

    async getJson(key, fallback) {
        const row = await this.sql().get('SELECT value FROM settings WHERE key = ?', [key]);
        try { return row ? JSON.parse(row.value) : fallback; } catch { return fallback; }
    }

    async setJson(key, value) {
        if (value == null) return this.sql().run('DELETE FROM settings WHERE key = ?', [key]);
        return this.sql().run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [key, JSON.stringify(value)]);
    }

    async chat() {
        if (this.envChat) return { id: this.envChat, name: '', fromEnv: true };
        return this.getJson('telegram_chat', null);
    }

    async prefs() {
        const saved = await this.getJson('telegram_prefs', {});
        // Язык записан не всегда: с TELEGRAM_CHAT_ID кнопку «Подключить» не нажимают (его ставит окно Telegram в «Настройках»).
        // Запасной — английский, как у всего приложения (frontend locales/index.js)
        const out = { lang: 'en', library: '' };
        for (const kind of KINDS) out[kind] = saved[kind] !== false;
        if (TEXT[saved.lang]) out.lang = saved.lang;
        out.library = libraryList(saved.library).join(' ');
        return out;
    }

    async texts() { return TEXT[(await this.prefs()).lang]; }

    size(bytes, t, lang) {
        const big = bytes >= GB;
        const n = new Intl.NumberFormat(lang, { maximumFractionDigits: 1 }).format(bytes / (big ? GB : MB));
        return `${n} ${t.units[big ? 1 : 0]}`;
    }

    // Запрос к Bot API. Токен — в адресе запроса, поэтому ни адрес, ни запрос целиком в журнал не пишем
    async api(method, params = {}, { timeoutMs = 20e3, form = null } = {}) {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), timeoutMs);
        try {
            const res = await this.fetch(`${API}/bot${this.token}/${method}`, form
                ? { method: 'POST', body: form, signal: ctrl.signal }
                : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(params), signal: ctrl.signal });
            const data = await res.json().catch(() => ({}));
            if (!data.ok) {
                throw Object.assign(new Error(data.description || `Telegram: HTTP ${res.status}`), {
                    status: res.status, retryAfter: Number(data.parameters?.retry_after) || 0,
                });
            }
            return data.result;
        } catch (e) {
            if (e.name === 'AbortError') throw Object.assign(new Error('Telegram не ответил'), { reason: 'tg-timeout' });
            if (e.status) throw e;
            const detail = e.cause?.code || e.message;
            throw Object.assign(new Error(`нет связи с Telegram (${detail})`), { reason: 'tg-offline', params: { detail } });
        } finally {
            clearTimeout(timer);
        }
    }

    // Токен бота — из .env или из «Настроек» (utils/secrets.js)
    get token() { return this.tokenOverride ?? secret('telegram'); }
    set token(value) { this.tokenOverride = value; }

    // Подходит ли токен: Telegram знает такого бота. { ok, bot } или null — Telegram не ответил
    async checkToken(token) {
        let res;
        try {
            res = await this.fetch(`${API}/bot${token}/getMe`, { signal: AbortSignal.timeout(15000) });
        } catch (e) {
            return null;
        }
        if (res.status === 401 || res.status === 404) return { ok: false };
        const data = await res.json().catch(() => null);
        return data?.ok ? { ok: true, bot: data.result?.username || '' } : null;
    }

    // Токен сменили в «Настройках»: прежнее имя бота и ожидание кода — от другого бота
    tokenChanged() {
        this.botName = '';
        this.pending = null;
        // Номера сообщений у каждого бота свои: с номером прежнего новый молчал бы, пока его номера не дорастут
        this.offset = 0;
        this.offsetLoaded = true;
        this.setJson('telegram_offset', null).catch(() => {});
    }

    async me() {
        if (!this.botName) this.botName = (await this.api('getMe')).username || '';
        return this.botName;
    }

    // Сообщения — по одному, с паузой. Слишком часто — Telegram отвечает 429 и говорит, сколько ждать
    enqueue(job) {
        const run = this.queue.then(async () => {
            for (let attempt = 0; ; attempt++) {
                try {
                    return await job();
                } catch (e) {
                    if (e.status === 429 && attempt < 2) { await sleep((e.retryAfter || 5) * 1000); continue; }
                    // Связь на секунду пропала или Telegram ответил 502/503 — со второй попытки уходит. Таймаут и 500/504 не
                    // повторяем: сообщение могло уже дойти, и повтор дал бы дубль
                    if ((e.reason === 'tg-offline' || e.status === 502 || e.status === 503) && attempt < 2) { await sleep(this.retryMs); continue; }
                    throw e;
                } finally {
                    await sleep(this.gapMs);
                }
            }
        });
        this.queue = run.catch(() => {});
        return run;
    }

    // Отправить, если чат привязан и этот вид сообщений не выключен. service — служебные (проверка,
    // привязка, копия по кнопке): их шлём всегда и без счёта. Возвращает, ушло ли сообщение
    async deliver(kind, text, { silent = true, document = null } = {}) {
        if (!this.token) return false;
        const chat = await this.chat();
        if (!chat) return false;
        if (kind !== 'service') {
            if ((await this.prefs())[kind] === false) return false;
            const now = Date.now();
            this.sent = this.sent.filter((at) => now - at < HOUR);
            if (kind !== 'problems' && this.sent.length >= PER_HOUR) {
                console.log(`[Telegram] Пропущено (${kind}): за час уже ${PER_HOUR} сообщений`);
                return false;
            }
            this.sent.push(now);
        }
        if (!document) {
            await this.enqueue(() => this.api('sendMessage', {
                chat_id: chat.id, text, parse_mode: 'HTML', disable_web_page_preview: true, disable_notification: silent,
            }));
            return true;
        }
        const blob = await fs.openAsBlob(document.file);
        // parts — куски одного файла (срезы без копирования), по сообщению на кусок; подпись с пояснением — у первого
        const pieces = document.parts?.map((p, i, all) => ({ name: p.name, data: blob.slice(p.start, p.end), caption: i === 0 ? text : esc(document.partText(i + 1, all.length)) }))
            || [{ name: document.name, data: blob, caption: text }];
        // Каждый кусок — своё задание: очередь повторяет при 502/429 только упавший кусок, а не всю копию с первой части (дубли в чате)
        for (const piece of pieces) {
            await this.enqueue(() => {
                const form = new FormData();
                form.append('chat_id', String(chat.id));
                form.append('caption', piece.caption);
                form.append('parse_mode', 'HTML');
                form.append('disable_notification', String(silent));
                form.append('document', piece.data, piece.name);
                return this.api('sendDocument', {}, { form, timeoutMs: 5 * 60e3 });
            });
        }
        return true;
    }

    async libraryLine(t) {
        const { library } = await this.prefs();
        const list = libraryList(library);
        if (list.length <= 1) return list.length ? `\n${link(t.open, list[0])}` : '';
        // Несколько адресов (дома, по VPN, из интернета): подпись у каждой ссылки — её хост, запятые, без «·» между
        return `\n${esc(t.open)}: ${list.map((u) => link(new URL(u).host, u)).join(', ')}`;
    }

    // Копии по расписанию (services/backups.js): проверка не прошла или второе место не записалось. Раз в сутки, как всякая проблема
    async backupProblem(kind, info = {}) {
        if (!this.token || !(await this.chat())) return false;
        const t = await this.texts();
        return this.problemOnce(kind, kind === 'check_failed' ? t.check_failed(info.name || '', info.why || '') : t.place_failed(info.why || ''));
    }

    // Одна и та же проблема — не чаще раза в сутки
    async problemOnce(key, text) {
        const state = await this.getJson('telegram_problems', {});
        if (state[key] && Date.now() - state[key] < 24 * HOUR) return false;
        const ok = await this.deliver('problems', text, { silent: false }).catch((e) => {
            console.error('[Telegram]', e.message);
            return false;
        });
        if (ok) await this.setJson('telegram_problems', { ...state, [key]: Date.now() });
        return ok;
    }

    // --- Привязка чата ---

    async status() {
        if (!this.token) return { configured: false };
        let bot = '';
        let error = '';
        let why = {};
        try { bot = await this.me(); } catch (e) { error = e.message; why = { reason: e.reason || '', params: e.params }; }
        const chat = await this.chat();
        const pending = this.pending && Date.now() < this.pending.expires && bot
            ? { code: this.pending.code, url: `https://t.me/${bot}?start=${this.pending.code}` }
            : null;
        return {
            configured: true, bot, error, ...why, pending,
            linked: chat ? { name: chat.name || '', fromEnv: !!chat.fromEnv } : null,
            prefs: await this.prefs(),
            backupAt: (await this.getJson('telegram_backup', {})).at || 0,
        };
    }

    async startLink({ lang, library } = {}) {
        if (!this.token) throw Object.assign(new Error('Бот не настроен: впишите токен в «Настройки → Уведомления»'), { status: 400, reason: 'tg-no-token' });
        await this.me();
        // Адрес, с которого нажали «Подключить», — в начало списка; остальные адреса владельца не стираем
        const have = libraryList((await this.prefs()).library);
        await this.savePrefs({ lang, library: libraryList([library, ...have].join(' ')).join(' ') });
        this.pending = { code: String(crypto.randomInt(100000, 1000000)), expires: Date.now() + LINK_TTL };
        this.poll().catch((e) => console.error('[Telegram]', e.message));
        return this.status();
    }

    // Слушаем чат. Пока ждём привязку — «/start <код>» (или просто код) от кого угодно: так чат и находится. Привязан и
    // «Загрузить» подключено — сообщения только из этого чата; чужие пропускаем молча
    async poll() {
        if (this.polling) return;
        this.polling = true;
        try {
            if (!this.offsetLoaded) {
                // Подтверждённое до перезапуска не придёт второй раз: иначе одна ссылка скачалась бы дважды
                this.offset = Number(await this.getJson('telegram_offset', 0)) || 0;
                this.offsetLoaded = true;
            }
            for (;;) {
                const waiting = this.pending && Date.now() < this.pending.expires;
                const chat = this.download ? await this.chat() : null;
                if (!this.token || (!waiting && !chat)) break;
                let updates;
                try {
                    updates = await this.api('getUpdates', { offset: this.offset, timeout: 25, allowed_updates: ['message'] }, { timeoutMs: 40e3 });
                } catch (e) {
                    // 409 — этого бота уже слушает другой сервер (вторая копия библиотеки с тем же токеном) или у него webhook:
                    // сообщения достаются то одному, то другому — говорим об этом в журнал раз в час, а не только первый раз
                    if (this.pollLoud(e) && (this.pollError !== e.message || Date.now() - (this.pollErrorAt || 0) > HOUR)) {
                        console.error('[Telegram] Чат:', e.message, e.status === 409 ? '— этого бота слушает ещё один сервер или у него webhook' : '');
                        this.pollErrorAt = Date.now();
                    }
                    this.pollError = e.message;
                    await sleep(e.status === 409 ? 60e3 : 5000);
                    continue;
                }
                this.pollError = '';
                this.pollFailSince = 0;
                for (const u of updates) {
                    this.offset = u.update_id + 1;
                    await this.onUpdate(u, chat).catch((e) => console.error('[Telegram]', e.message));
                }
                if (updates.length) await this.setJson('telegram_offset', this.offset);
            }
        } finally {
            this.polling = false;
            if (this.pending && Date.now() >= this.pending.expires) this.pending = null;
        }
    }

    // Писать ли сбой чтения чата в журнал. Короткие (обрыв, таймаут, 5xx, 429) бот переживает сам — каждую ночь Telegram на минуту
    // отвечает Bad Gateway, и «Ошибки» были бы забиты; пишем, когда чтение не проходит дольше POLL_QUIET_MS. Остальное (409, 401) — сразу
    pollLoud(e, now = Date.now()) {
        const short = e.reason === 'tg-timeout' || e.reason === 'tg-offline' || e.status >= 500 || e.status === 429;
        if (!short) return true;
        if (!this.pollFailSince) this.pollFailSince = now;
        return now - this.pollFailSince > POLL_QUIET_MS;
    }

    async onUpdate(u, chat) {
        const m = u.message;
        if (m?.chat?.type === 'private' && this.pending) {
            const code = String(m.text || '').trim().replace(/^\/start\s*/i, '');
            if (code === this.pending.code) return this.bind(m.chat);
        }
        if (!chat || !this.download) return;
        if (!m || String(m.chat?.id) !== String(chat.id)) return;
        // Ссылка — текстом или под словом (так её шлёт «Поделиться» из браузера)
        const entities = [...(m.entities || []), ...(m.caption_entities || [])].filter((e) => e.type === 'text_link').map((e) => e.url);
        const links = [...new Set([...(String(m.text || m.caption || '').match(/https?:\/\/[^\s<>"]+/g) || []), ...entities])].slice(0, 5);
        if (!links.length) return this.deliver('service', (await this.texts()).bot_help);
        for (const url of links) await this.startDownload({ url });
    }

    async startDownload(what) {
        const t = await this.texts();
        let text;
        try {
            const r = await this.download(what);
            text = r.already ? t.dl_already(r.title) : t.dl_started(r.title);
        } catch (e) {
            text = e.reason === 'off' ? t.dl_off : e.reason === 'site' ? t.dl_site : t.dl_failed(uploadWhy(t, { reason: e.reason, params: e.params, error: e.message }));
        }
        await this.deliver('service', text);
    }

    // Загрузка, начатая отсюда, встала на сборе ссылок (services/myjd.js, onStage): капча или ошибка
    async downloadStage(job) {
        const t = await this.texts();
        const { lang } = await this.prefs();
        const text = job.stage === 'captcha' ? t.dl_captcha(job.title, job.captcha || '?')
            : job.error === 'space' ? t.dl_stopped(job.title, t.dl_space(this.size(job.need || 0, t, lang), this.size(job.free || 0, t, lang)))
                : t.dl_stopped(job.title, t.dl_why[job.error] || esc(uploadWhy(t, job)));
        await this.deliver('service', text, { silent: job.stage !== 'captcha' });
    }

    async bind(chat) {
        this.pending = null;
        const name = [chat.first_name, chat.last_name].filter(Boolean).join(' ') + (chat.username ? ` (@${chat.username})` : '');
        await this.setJson('telegram_chat', { id: chat.id, name: name.trim() });
        console.log('[Telegram] Чат привязан');
        const t = await this.texts();
        const prefs = await this.prefs();
        const list = KINDS.filter((k) => prefs[k]).map((k) => t.kinds[k]).join('; ');
        await this.deliver('service', t.linked(list || '—')).catch((e) => console.error('[Telegram]', e.message));
        getIo()?.emit('telegram-changed');
    }

    async unlink() {
        this.pending = null;
        await this.setJson('telegram_chat', null);
        getIo()?.emit('telegram-changed');
    }

    async savePrefs(changes = {}) {
        const prefs = await this.prefs();
        for (const kind of KINDS) if (typeof changes[kind] === 'boolean') prefs[kind] = changes[kind];
        if (TEXT[changes.lang]) prefs.lang = changes.lang;
        if (typeof changes.library === 'string') prefs.library = libraryList(changes.library).join(' ');
        await this.setJson('telegram_prefs', prefs);
        return prefs;
    }

    async test() {
        const t = await this.texts();
        if (!(await this.deliver('service', t.test + (await this.libraryLine(t))))) {
            throw Object.assign(new Error('Чат не привязан'), { status: 400, reason: 'tg-no-chat' });
        }
    }

    // --- Загрузки ---

    // Загрузка кончилась, а страницы с ней никто не смотрел (services/uploads.js)
    async uploadFinished({ name, state, error, reason, params, folder, target, same, mode, version, shelf, unattended, need = 0, free = 0 }) {
        if (!unattended || !this.token) return;
        const t = await this.texts();
        const id = folder || target;
        const row = id ? await this.sql().get('SELECT id, title, link, meta_locked FROM games WHERE id = ?', [id]) : null;
        const title = row ? shownTitle(row).title : id;
        let text;
        let silent = true;
        // С полки (uploads.js, swapIn) — не «обновлена»: прежней версии в библиотеке не было
        if (state === 'done' && same) text = t.same(title);
        else if (state === 'done') text = mode === 'patch' ? t.patched(title) : !target ? t.added(title) : shelf ? t.unshelved(title, version) : t.updated(title, version);
        else if (state === 'password') { text = t.upload_password(name); silent = false; }
        else if (state === 'space') { const { lang } = await this.prefs(); text = t.upload_space(name, this.size(need, t, lang), this.size(free, t, lang)); silent = false; }
        else { text = t.upload_error(name, uploadWhy(t, { reason, params, error })); silent = false; }
        await this.deliver('uploads', text + (await this.libraryLine(t)), { silent });
    }

    // --- Игра остановилась или не открылась у человека (services/gameTrouble.js) ---

    // Одна строка владельцу: кто, на каком устройстве, какая игра. Раздел «Проблемы»; без чата и токена молчит
    async gameTrouble({ kind, game, title, name, device, why, origin }) {
        if (!this.token || !(await this.chat())) return false;
        const t = await this.texts();
        if (kind === 'unreachable') return this.deliver('problems', t.game_unreachable(name, device, origin), { silent: false });
        return this.deliver('problems', t.game_crash(name, device, title || game, why), { silent: false });
    }

    // --- Раз в час: место на диске и копия ---

    // Часы идут всегда: токен могут вписать в «Настройках» и позже. Без токена и чата проверки молчат
    start() {
        // Слушать чат — при каждом вызове: токен вписали или сменили в «Настройках» (server.js)
        this.poll().catch((e) => console.error('[Telegram]', e.message));
        if (this.started) return;
        this.started = true;
        // Две строки в «Задачах»: диск и копия. Ответ службы попадает в журнал только когда что-то ушло в чат (quiet)
        const FIRST_MS = 2 * 60e3;
        const disk = jobs.wrap('tgd', () => this.checkDisk(), { every: HOUR, first: FIRST_MS, quiet: true });
        const backup = jobs.wrap('tgb', () => this.checkBackup(), { every: HOUR, first: FIRST_MS, sum: (r) => (r?.sent ? { sent: 1 } : null) });
        const tick = () => {
            if (!this.token) return;
            disk().catch((e) => console.error('[Telegram] Диск:', e.message));
            backup().catch((e) => console.error('[Telegram] Копия:', e.message));
        };
        setTimeout(tick, FIRST_MS).unref();
        setInterval(tick, HOUR).unref();
    }

    // Меньше порога («Настройки → Уведомления» или DISK_WARN_GB, 10 ГБ) — сообщаем. Снова — только если стало меньше ещё на 5 ГБ;
    // освободилось больше чем на 5 ГБ сверх порога — забываем, что предупреждали
    async checkDisk() {
        if (!(await this.chat())) return;
        const st = await fsp.statfs(this.gamesDir);
        const free = st.bavail * st.bsize;
        const limit = option('disk_warn_gb') * GB;
        const state = await this.getJson('telegram_disk', {});
        if (free >= limit + 5 * GB) {
            if (state.warnedFree) await this.setJson('telegram_disk', null);
            return;
        }
        if (free >= limit || (state.warnedFree && free > state.warnedFree - 5 * GB)) return;
        const avg = (await this.sql().get('SELECT AVG(size) AS a FROM games WHERE size > 0'))?.a || 0;
        const t = await this.texts();
        const { lang } = await this.prefs();
        if (await this.deliver('problems', t.disk_low(this.size(free, t, lang), avg ? Math.floor(free / avg) : 0), { silent: false })) {
            await this.setJson('telegram_disk', { warnedFree: free });
            return { sent: 1 };
        }
    }

    // Сервер запущен после обрыва (питание, OOM, kill -9) и простоял не меньше получаса — одно сообщение со звуком. Нормальная
    // остановка (docker stop, выкладка, выключение машины) молчит: владелец сам выключает сервер, и шум ему не нужен. Порог
    // перекрывает и точность метки простоя (10 минут), и быстрый автоперезапуск docker. Не problemOnce: два разных сбоя за
    // сутки — два сообщения
    async serverBack({ downMs, clean }) {
        if (clean || !(downMs >= SERVER_BACK_MS)) return false;
        const t = await this.texts();
        return this.deliver('problems', t.server_back(this.duration(downMs, t)), { silent: false });
    }

    // «9 ч», «1 ч 30 мин», «40 мин»
    duration(ms, t) {
        const m = Math.max(1, Math.round(ms / 60e3));
        return m >= 60 ? `${Math.floor(m / 60)} ${t.time[0]}${m % 60 ? ` ${m % 60} ${t.time[1]}` : ''}` : `${m} ${t.time[1]}`;
    }

    // Обновление встало ждать, пока в библиотеке играют (services/deployWait.js): одно сообщение на обновление, без звука
    async deployWaiting({ sha, deadline, busy }) {
        const t = await this.texts();
        const what = (busy || []).map((b) => t.deploy_busy[b.kind]).filter(Boolean).join(', ');
        if (!what || !sha || !deadline) return false;
        return this.deliver('problems', t.deploy_wait(sha.slice(0, 7), what, this.duration(Math.max(0, deadline - Date.now()), t)));
    }

    // Отпечаток того, что человек не скачает заново: его данные об играх, список «Хочу поиграть» и
    // сейвы (имя, размер, время файла). Найденное поиском сюда не входит — само по себе копию не шлёт
    async changeMark() {
        const h = crypto.createHash('sha1');
        h.update(JSON.stringify(await this.sql().all(
            'SELECT id, title, status, rating, link, my_version, meta_locked, lastPlayed, playtime FROM games ORDER BY id'
        )));
        h.update(JSON.stringify(await this.sql().all('SELECT key FROM wishlist ORDER BY key')));
        const dirs = (await fsp.readdir(this.savesDir).catch(() => [])).filter((n) => !n.startsWith('.')).sort();
        for (const dir of dirs) {
            for (const f of (await fsp.readdir(path.join(this.savesDir, dir)).catch(() => [])).sort()) {
                const st = await fsp.stat(path.join(this.savesDir, dir, f)).catch(() => null);
                if (st?.isFile()) h.update(`${dir}/${f}:${st.size}:${Math.round(st.mtimeMs)}\n`);
            }
        }
        // Люди: их строки (в том числе отмеченные картинки галереи) и сейвы (_saves/.people/<id>/<игра>/…). Добавляется,
        // только если они есть, — у владельца без других людей отпечаток тот же, что и до них, и копия не уходит лишний раз
        // после обновления
        for (const table of ['user_games', 'user_wishlist', 'user_gallery_favorites', 'gallery_looks']) {
            const rows = await this.sql().all(`SELECT * FROM ${table} ORDER BY 1, 2`).catch(() => []);
            if (rows.length) h.update(`${table}:${JSON.stringify(rows)}`);
        }
        // Кому какие игры открыты: сменился список — копия уходит, иначе изменение доступа в ней не увидели бы. Как и выше, только
        // когда есть ограниченные люди или записи доступа
        const limited = await this.sql().all('SELECT id FROM users WHERE games_limited = 1 ORDER BY id').catch(() => []);
        const access = await this.sql().all('SELECT user_id, game_id FROM user_game_access ORDER BY 1, 2').catch(() => []);
        if (limited.length || access.length) h.update(`access:${JSON.stringify(limited)}${JSON.stringify(access)}`);
        const peopleDir = path.join(this.savesDir, '.people');
        for (const uid of (await fsp.readdir(peopleDir).catch(() => [])).sort()) {
            const games = (await fsp.readdir(path.join(peopleDir, uid)).catch(() => [])).filter((n) => !n.startsWith('.')).sort();
            for (const dir of games) {
                for (const f of (await fsp.readdir(path.join(peopleDir, uid, dir)).catch(() => [])).sort()) {
                    const st = await fsp.stat(path.join(peopleDir, uid, dir, f)).catch(() => null);
                    if (st?.isFile()) h.update(`.people/${uid}/${dir}/${f}:${st.size}:${Math.round(st.mtimeMs)}\n`);
                }
            }
        }
        return h.digest('hex');
    }

    // Копия базы и сейвов в чат — беззвучно. Сама: не чаще раза в 20 часов и только если что-то
    // изменилось с прошлой. force — кнопка «Отправить копию сейчас»
    async checkBackup({ force = false } = {}) {
        if (!this.token || !(await this.chat())) return { sent: false };
        const prefs = await this.prefs();
        const state = await this.getJson('telegram_backup', {});
        const mark = await this.changeMark();
        if (!force && (!prefs.backup || state.mark === mark || (state.at && Date.now() - state.at < 20 * HOUR))) return { sent: false };
        const t = TEXT[prefs.lang];
        const dir = await fsp.mkdtemp(path.join(this.tmpDir, 'tg_backup_'));
        try {
            const password = secret('backup');
            const b = this.forTelegram ? await this.forTelegram(dir, { password, fresh: force, mark }) : await this.buildBackup(dir, { password });
            // Больше предела — частями (partsOf); слишком много частей — как раньше, раз в сутки просим скачать руками
            const parts = b.size > this.limitBytes ? partsOf(b.size, b.name, this.partBytes) : null;
            if (parts && parts.length > MAX_PARTS) {
                await this.problemOnce('backup_big', t.backup_big(this.size(b.size, t, prefs.lang)));
                return { sent: false };
            }
            const caption = t.backup(b.games, b.saves, this.size(b.size, t, prefs.lang)) + (password ? t.backup_locked : '') + (parts ? t.backup_parts(b.name, parts.length) : '');
            const sent = await this.deliver(force ? 'service' : 'backup', caption, { document: { file: b.file, name: b.name, ...(parts ? { parts, partText: t.backup_part } : {}) } });
            if (sent) {
                await this.setJson('telegram_backup', { at: Date.now(), mark });
                console.log(`[Telegram] Копия отправлена: ${b.name}, ${Math.round(b.size / 1024)} КБ`);
            }
            return { sent };
        } catch (e) {
            await this.problemOnce('backup_failed', t.backup_failed(e.message));
            throw e;
        } finally {
            await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
        }
    }
}

module.exports = new TelegramService();
module.exports.TelegramService = TelegramService;
module.exports.KINDS = KINDS;
module.exports.partsOf = partsOf;
