# Общее для шагов сборки. Шаги идут во внутренних контейнерах БЕЗ docker.sock; раннер их только запускает.
# Подключается из шагов: . /kit/steps/common.sh
set -euo pipefail
export LC_ALL=C
umask 022

# git: системный и пользовательский конфиги не читаем, хуки выключены, локальный протокол запрещён.
# GIT_CONFIG_COUNT — уровень «командной строки», он сильнее любого .git/config в томе.
export HOME=/tmp/kit-home GIT_CONFIG_NOSYSTEM=1
mkdir -p "$HOME"
export GIT_CONFIG_COUNT=4
export GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0=/dev/null
export GIT_CONFIG_KEY_1=protocol.file.allow GIT_CONFIG_VALUE_1=never
export GIT_CONFIG_KEY_2=advice.detachedHead GIT_CONFIG_VALUE_2=false
export GIT_CONFIG_KEY_3=init.defaultBranch GIT_CONFIG_VALUE_3=main

# стандартный вывод контейнера читает раннер (docker logs): туда — только короткие строки по-английски,
# подробный лог — в файл в своём томе
exec 3>&1
say() { echo "$*" >&3; }
log() { echo "[$(date '+%F %T')] $*"; }
die() { echo "ERROR: $*"; say "ERROR: $*"; exit 1; }
to_log() { mkdir -p "$(dirname "$1")"; exec >>"$1" 2>&1; }

# sha256 файла против ожидаемого
check_sha256() {  # файл сумма
  local got; got=$(sha256sum "$1" | cut -d' ' -f1)
  [ "$got" = "$2" ] || die "sha256 mismatch: $1 ($got, expected $2)"
}

# сумма из kit/files.sha256 по имени
pinned_sha() { awk -v n="$1" '$2 == n {print $1}' /kit/files.sha256; }

# в конце шага — пик памяти контейнера (cgroup v2), раннер пишет его в итоговую строку
report_peak() { say "PEAK $(cat /sys/fs/cgroup/memory.peak 2>/dev/null || echo 0)"; }

# Отпечаток шага: его скрипт и общий код, пины, хеши, колёса pip, образы (KIT_IMAGES от раннера) и отпечатки
# шагов, от которых он зависит. В метку .ok-* шаг пишет отпечаток, check.sh сверяет его с набором: после правки
# пинов или шага метка прошлой версии не совпадёт, и шаг пойдёт заново вместе со всеми следующими.
# Цель (T) и LTO меняют только ядро и RetroArch; JOBS не входит — от числа задач результат не зависит.
kit_fp() {  # шаг: fetch-apt|fetch|stage1|core|frontend
  local deps=""
  case "$1" in stage1) deps="fetch-apt fetch" ;; core) deps="stage1" ;; frontend) deps="core" ;; esac
  {
    echo "step=$1 dummy=${DUMMY:-0} images=${KIT_IMAGES:-}"
    case "$1" in core|frontend) echo "target=${T:?} lto=${LTO_MODE:-}" ;; esac
    cat /kit/pins.txt /kit/files.sha256 /kit/requirements.txt /kit/steps/common.sh "/kit/steps/$1.sh"
    if [ "$1" = fetch ]; then cat /kit/licenses/*; fi
    for d in $deps; do kit_fp "$d"; done
  } | sha256sum | cut -d' ' -f1
}
mark_done() { kit_fp "$1" > "$2"; }   # шаг файл_метки
