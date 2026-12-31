#!/usr/bin/env bash
# Бэкап незаменимых данных установки: сейвы, база, .env и опись игр.
# Сами игры (это десятки и сотни гигабайт) не копируем: их можно скачать заново, а опись сохраняем.
# Запускается таймером rpg-backup.timer; вручную: systemctl start rpg-backup
set -Eeuo pipefail

DATA_DIR=${DATA_DIR:-/srv/mimikin/games}
APP_DIR=$(cd "$(dirname "$0")/.." && pwd)
# shellcheck source=deploy/notify.sh
source "$APP_DIR/deploy/notify.sh"
# Любая ошибка — сообщение в Telegram (если он подключён), а не только строка в журнале
trap 'notify_telegram "⚠️ Ночной бэкап библиотеки не удался — подробности: journalctl -u rpg-backup"' ERR
BACKUP_DIR=${BACKUP_DIR:-/var/backups/rpg-library}

# Ротация: 7 последних дней, 4 последние недели и 12 последних месяцев, в которых архивы ЕСТЬ, — из каждого дня, недели и
# месяца самый поздний. Так же, как у копий библиотеки (api/src/services/backups.js, keepCopies). Новейший не стирается никогда.
# Трогаем только свои имена rpg-backup_ГГГГ-ММ-ДД_ЧЧММ.tar.gz в одной папке: чужие файлы и недописанные .part остаются.
# Архивы «из будущего» (часы сбились) в расчёт не входят. Вторичный проход ничего лишнего не стирает.
# Время в имени — местное, как его ставит date ниже; неделя — ISO (+%G-W%V)
rotate() {
    local dir=$1 limit f d w m keep first=1 nd=0 nw=0 nm=0
    local -A days=() weeks=() months=() week_of=()
    # ROTATE_TODAY — «сегодня» для проверки (tests/deploy/test.sh): календарь в ней не зависит от дня запуска
    limit=$(date -d "${ROTATE_TODAY:-$(date +%F)} + 1 day" +%F)
    local files
    files=$(ls -1 "$dir" 2>/dev/null | grep -E '^rpg-backup_[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{4}\.tar\.gz$' | sort -r || true)
    for f in $files; do
        d=${f#rpg-backup_}; d=${d:0:10}
        [[ "$d" > "$limit" ]] && continue
        keep=0
        if [ "$first" = 1 ]; then keep=1; first=0; fi
        if [ -z "${week_of[$d]:-}" ]; then week_of[$d]=$(date -d "$d" +%G-W%V); fi
        w=${week_of[$d]}; m=${d:0:7}
        if [ "$nd" -lt 7 ] && [ -z "${days[$d]:-}" ]; then days[$d]=1; nd=$((nd + 1)); keep=1; fi
        if [ "$nw" -lt 4 ] && [ -z "${weeks[$w]:-}" ]; then weeks[$w]=1; nw=$((nw + 1)); keep=1; fi
        if [ "$nm" -lt 12 ] && [ -z "${months[$m]:-}" ]; then months[$m]=1; nm=$((nm + 1)); keep=1; fi
        if [ "$keep" = 0 ]; then rm -f -- "$dir/$f"; fi
    done
}

main() {
    local stamp archive
    stamp=$(date +%Y-%m-%d_%H%M)
    # Временная папка; trap удалит её при любом выходе — и при успехе, и при ошибке
    TMP=$(mktemp -d)
    trap 'rm -rf "$TMP"' EXIT

    # 1. База: .backup делает согласованную копию, даже если сервер в этот момент пишет.
    #    Простой cp работающей SQLite-базы может скопировать её «посередине записи».
    sqlite3 "$DATA_DIR/library.db" ".backup '$TMP/library.db'"
    if [ "$(sqlite3 "$TMP/library.db" 'PRAGMA integrity_check;')" != "ok" ]; then
        echo "Копия базы повреждена, бэкап не создан" >&2
        notify_telegram "⚠️ Ночной бэкап: копия базы повреждена, бэкап не создан"
        exit 1
    fi

    # 2. Сейвы и настройки установки (в .env секреты — поэтому ниже права 600/700).
    #    История сейвов (_saves/.history и у каждого человека _saves/.people/<id>/.history) — страховка на ближайшие
    #    часы, в ночную копию не идёт. Шаблон без пути ловит папку на любой глубине
    tar -C "$DATA_DIR" --exclude='.history' -cf - _saves | tar -C "$TMP" -xf -
    cp -a "$APP_DIR/.env" "$TMP/prod.env"
    # Ключ шифрования секретов в базе (без SECRETS_KEY в .env он здесь): без него ключи служб из копии не прочитать
    if [ -f "$DATA_DIR/_media/.secrets.key" ]; then cp -a "$DATA_DIR/_media/.secrets.key" "$TMP/secrets.key"; fi

    # 3. Опись игр: сами игры не копируем, но будем знать, что восстанавливать
    ls -1 "$DATA_DIR" > "$TMP/games.txt"

    # 4. Архив пишем во временный файл и только потом переименовываем:
    #    недописанный архив (сбой, нет места) никогда не будет выглядеть как готовый
    mkdir -p "$BACKUP_DIR"
    chmod 700 "$BACKUP_DIR"
    archive="$BACKUP_DIR/rpg-backup_$stamp.tar.gz"
    tar -czf "$archive.part" -C "$TMP" .
    tar -tzf "$archive.part" > /dev/null   # архив читается целиком — иначе ошибка
    mv "$archive.part" "$archive"
    chmod 600 "$archive"

    # 5. Ротация 7 дней / 4 недели / 12 месяцев — только после того, как новый архив лёг на место
    rotate "$BACKUP_DIR"

    echo "Бэкап готов: $archive ($(du -h "$archive" | cut -f1)), архивов всего: $(find "$BACKUP_DIR" -name 'rpg-backup_*.tar.gz' | wc -l)"
}

# `backup.sh rotate [папка]` — только ротация, без сборки архива (проверка в tests/deploy/test.sh и ручная уборка)
if [ "${1:-}" = rotate ]; then
    rotate "${2:-$BACKUP_DIR}"
    exit 0
fi

main "$@"; exit
