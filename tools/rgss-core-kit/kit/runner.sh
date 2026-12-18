#!/bin/sh
# Раннер сборки (образ docker:cli по digest). Единственный контейнер с docker.sock.
# Тома НЕ монтирует и файлы сборки не трогает: ни git, ни cp, ни tar, ни sh над содержимым томов.
# Сам делает только docker pull, create + cp + start (то есть docker run), inspect, stats, logs, wait, kill, rm
# и volume create — с постоянными аргументами. Всё, что работает с файлами (скачивание, лицензии, хеши,
# упаковка), идёт во внутренних контейнерах без сокета: kit/steps/*.sh. Из томов наружу выходит один tar
# из обычных файлов (шаг pack), его раннер забирает docker cp и сверяет sha256.
# Вывод внутренних контейнеров (docker logs) — чужие данные: показываем только печатный ASCII.
#
#   sh runner.sh [цель...]      цели: jspi (сборка 3: сборка 2 + ожидание файлов без остановки страницы),
#                               unthreaded (сборка 2), threaded; без аргументов — jspi unthreaded (так зовёт run.ps1)
# Цели собираются по очереди в одном запуске. Общие шаги (пакеты Ubuntu, исходники, этап 1) идут один раз, у каждой цели —
# свои шаги core и frontend в своих томах (core-<цель>, front-<цель>). Не вышла одна цель — следующая всё равно собирается;
# стоп всему — только проверка томов или сторож (время, диск, память).
# Переменные для проверки набора (run.ps1 их не задаёт): MKXPZ_PREFIX (имена томов и контейнеров),
# MKXPZ_UNTIL=fetch|stage1 (остановиться после шага), MKXPZ_DUMMY=1 (шаги-пустышки), CPUS, JOBS, MEM_MB,
# MIN_AVAIL_MB, MIN_FREE_GB, STAGE1_LIMIT_MIN, RESUME=0, FRESH=1, CONFIGURE_ONLY=1 (core.sh, frontend.sh).
# HOST_FREE_GB задаёт run.ps1: сколько было свободно на диске Windows с данными Docker перед запуском.
set -eu
set -o pipefail

TARGETS=${*:-jspi unthreaded}
_seen=" "
for _t in $TARGETS; do
  case "$_t" in unthreaded|threaded|jspi) ;; *) echo "usage: runner.sh [unthreaded|threaded|jspi]..."; exit 2 ;; esac
  case "$_seen" in *" $_t "*) echo "runner.sh: target $_t given twice"; exit 2 ;; esac
  _seen="$_seen$_t "
done
T=''   # цель текущего шага core/frontend (run_target)
P=${MKXPZ_PREFIX:-mkxpz}
UNTIL=${MKXPZ_UNTIL:-all}
DUMMY=${MKXPZ_DUMMY:-0}
KIT=/kit
LOGF=/tmp/runner.log
RUNNER_IMAGE=docker@sha256:4e60c31615e83523afbb59773b25d055c0da9edcd5f80a4c6a6eebad49de1a25
UBUNTU=ubuntu@sha256:168a88cc61bdd95c8f871e3903d4e0a525e340c2b28a70dadd6d1503ecc7c391
EMSDK=emscripten/emsdk@sha256:92c97951b9a6835cb5da9592e9d95226f67e09ecd01a541d817a5b4801f235a4
V_FETCH=$P-fetch
V_STAGE1=$P-stage1
VOLUMES="$V_FETCH $V_STAGE1"
for _t in $TARGETS; do VOLUMES="$VOLUMES $P-core-$_t $P-front-$_t"; done
# LTO_MODE=default — как в CI (-Db_lto=true): финальная компоновка с RetroArch делает LTO по всему ядру сразу.
# На сервере (16 ГБ, рядом прод) она не влезла ни с полным LTO, ни с ThinLTO, а без LTO не собирается
# mkxp-sandbox-ruby_12.c. CI проходит с полным LTO на раннере с 16 ГБ.
LTO_MODE=${LTO_MODE:-default}
THINLTO_JOBS=${THINLTO_JOBS:-1}

# --- ограничения: от машины Docker (/proc/meminfo и nproc в контейнере — её) ----------------
VM_MEM_MB=$(awk '/^MemTotal/ {print int($2/1024)}' /proc/meminfo)
VM_CPUS=$(nproc)
VM_MEM_GB=$(( (VM_MEM_MB + 512) / 1024 ))
# задачи компиляции: по 4 ГБ на каждую и 4 ГБ про запас (CI на 16 ГБ гонит 6 задач — с нами с запасом)
_jobs=$(( (VM_MEM_GB - 4) / 4 ))
if [ "$_jobs" -gt "$VM_CPUS" ]; then _jobs=$VM_CPUS; fi
if [ "$_jobs" -lt 1 ]; then _jobs=1; fi
CPUS=${CPUS:-$VM_CPUS}
JOBS=${JOBS:-$_jobs}
MEM_MB=${MEM_MB:-$(( VM_MEM_MB - 1536 ))}   # полтора гигабайта остаются самой машине Docker и раннеру
MIN_FREE_GB=${MIN_FREE_GB:-15}
# На Docker Desktop df внутри показывает виртуальный диск машины Docker (до ~1 ТБ), а не место на диске Windows:
# поэтому ещё считаем, сколько сборка заняла с начала этого запуска, и не даём съесть больше HOST_FREE_GB - 5.
HOST_FREE_GB=${HOST_FREE_GB:-}
# память машины Docker почти вся отдана контейнеру сборки; порог только ловит чужого пожирателя памяти
MIN_AVAIL_MB=${MIN_AVAIL_MB:-300}
STAGE1_LIMIT_MIN=${STAGE1_LIMIT_MIN:-150}

# проверка томов и упаковка видят тома всех целей этого запуска, только на чтение
MOUNTS_RO="-v $V_FETCH:/v/fetch:ro -v $V_STAGE1:/v/stage1:ro"
for _t in $TARGETS; do MOUNTS_RO="$MOUNTS_RO -v $P-core-$_t:/v/core-$_t:ro -v $P-front-$_t:/v/front-$_t:ro"; done
HALT=0   # сторож остановил шаг (время, диск, память): следующую цель не начинаем

say() { echo "$*"; }
# чужой вывод: только табуляция, перевод строки и печатный ASCII, не длиннее 200 знаков
clean() { tr -cd '\11\12\40-\176' | cut -c1-200; }
gbs() { awk -v m="${1:-0}" 'BEGIN {printf "%.1f", m / 1024}'; }
free_gb() { df -Pk / | awk 'NR == 2 {print int($4 / 1048576)}'; }
avail_mb() { awk '/^MemAvailable/ {print int($2 / 1024)}' /proc/meminfo; }
# текущая память контейнера по данным Docker (не из самого контейнера), в МБ
mem_mb() {
  docker stats --no-stream --format '{{.MemUsage}}' "$1" 2>/dev/null | awk '{
    v = $1; u = $1; gsub(/[0-9.]/, "", u); gsub(/[^0-9.]/, "", v); m = 1
    if (u == "GiB") m = 1024; else if (u == "KiB" || u == "kB") m = 1 / 1024; else if (u == "B") m = 1 / 1048576
    printf "%d", v * m }'
}
tname() {
  case "$1" in jspi) echo "сборка 3" ;; unthreaded) echo "сборка 2" ;; *) echo "сборка $1" ;; esac
}
label() {
  case "$1" in
    fetch-apt) echo "скачивание пакетов Ubuntu" ;;
    fetch) echo "скачивание и сверка исходников" ;;
    stage1) echo "этап 1 (Ruby в C)" ;;
    core) echo "ядро, $(tname "$T")" ;;
    frontend) echo "RetroArch и итоговая компоновка, $(tname "$T")" ;;
    *) echo "$1" ;;
  esac
}

# Создать контейнер шага, положить в ЕГО файловую систему (не в том) файлы набора, запустить.
# start_c имя образ сеть память_МБ "тома" команда...
start_c() {
  name=$1; image=$2; net=$3; mem=$4; mounts=$5; shift 5
  docker rm -f "$name" >/dev/null 2>&1 || true
  # shellcheck disable=SC2086  # тома — постоянные строки без пробелов внутри
  docker create --name "$name" --label mkxpz=1 --network "$net" \
    --cpus "$CPUS" --memory "${mem}m" --memory-swap "$((mem + 2048))m" --oom-score-adj 1000 \
    --pids-limit 8192 --security-opt no-new-privileges \
    --cap-drop NET_RAW --cap-drop MKNOD --cap-drop AUDIT_WRITE \
    -e JOBS="$JOBS" -e LTO_MODE="$LTO_MODE" -e THINLTO_JOBS="$THINLTO_JOBS" -e TZ="${TZ:-UTC}" \
    -e DUMMY="$DUMMY" -e DUMMY_SLEEP="${MKXPZ_DUMMY_SLEEP:-2}" -e KIT_IMAGES="$UBUNTU $EMSDK" \
    -e RESUME="${RESUME:-1}" -e FRESH="${FRESH:-0}" -e CONFIGURE_ONLY="${CONFIGURE_ONLY:-0}" \
    $mounts "$image" "$@" >/dev/null
  docker cp -q "$KIT/." "$name:/kit/"
  docker start "$name" >/dev/null
}

# Ждать шаг: раз в минуту строка хода, сторожа времени, диска и памяти. Возвращает код выхода шага.
# watch имя метка лимит_мин
watch() {
  name=$1; lbl=$2; lim=$3
  t0=$(date +%s); tick=0; peak=0; cur=0; reason=""
  while [ "$(docker inspect -f '{{.State.Running}}' "$name" 2>/dev/null)" = true ]; do
    sleep 5; tick=$((tick + 1))
    if [ $((tick % 6)) = 0 ]; then
      cur=$(mem_mb "$name"); cur=${cur:-0}
      if [ "$cur" -gt "$peak" ]; then peak=$cur; fi
    fi
    if [ $((tick % 12)) = 0 ]; then
      n=$(docker logs --tail 30 "$name" 2>&1 | clean | grep -o '\[[0-9]*/[0-9]*\]' | tail -1 || true)
      say "[$(date +%H:%M)] $lbl: $(( ($(date +%s) - t0) / 60 )) мин, память $(gbs "$cur") ГБ, пик $(gbs "$peak") ГБ${n:+, шаг $n}"
    fi
    if [ $(( $(date +%s) - t0 )) -gt $((lim * 60)) ]; then reason="время шага вышло ($lim мин)"; fi
    f=$(free_gb); if [ "$f" -lt "$MIN_FREE_GB" ]; then reason="на диске Docker осталось $f ГБ"; fi
    if [ -n "$HOST_FREE_GB" ] && [ $((FREE0 - f)) -gt $((HOST_FREE_GB - 5)) ]; then
      reason="сборка заняла $((FREE0 - f)) ГБ, а на диске Windows было свободно $HOST_FREE_GB ГБ"
    fi
    a=$(avail_mb); if [ "$a" -lt "$MIN_AVAIL_MB" ]; then reason="у машины Docker свободно только $a МБ памяти"; fi
    if [ -n "$reason" ]; then
      say "СТОП, $lbl: $reason"
      HALT=1
      docker kill "$name" >/dev/null 2>&1 || true
      break
    fi
  done
  rc=$(docker wait "$name" 2>/dev/null | tr -cd 0-9 || true); rc=${rc:-1}
  if [ -n "$reason" ]; then rc=124; fi
  # число из чужого вывода — только через awk, не в $(( )): «PEAK 08» уронил бы оболочку раннера
  pk=$(docker logs --tail 5 "$name" 2>&1 | clean | awk '/^PEAK [0-9]+$/ {v = $2} END {if (v != "") printf "%d", v / 1048576}' || true)
  say "[$(date +%H:%M)] $lbl: конец, код $rc, $(( ($(date +%s) - t0) / 60 )) мин${pk:+, пик памяти $pk МБ}"
  if [ "$rc" != 0 ]; then
    say "Последние строки шага:"
    docker logs --tail 12 "$name" 2>&1 | clean | sed 's/^/  | /' || true
    if [ "$rc" = 137 ]; then
      say "Код 137: процесс убит — скорее всего, не хватило памяти (лимит $MEM_MB МБ). Дай Docker больше: memory=24GB в .wslconfig."
    fi
  fi
  docker rm "$name" >/dev/null 2>&1 || true
  return "$rc"
}

# Ждать служебный контейнер (check, pack) не дольше лимита, потом docker kill. Печатает код выхода
# (сообщение — в stderr: stdout забирает $(...)).
wait_c() {  # имя лимит_мин
  end=$(( $(date +%s) + $2 * 60 ))
  while [ "$(docker inspect -f '{{.State.Running}}' "$1" 2>/dev/null)" = true ]; do
    if [ "$(date +%s)" -gt "$end" ]; then say "СТОП: $1 не уложился в $2 мин" >&2; docker kill "$1" >/dev/null 2>&1 || true; break; fi
    sleep 2
  done
  docker wait "$1" 2>/dev/null | tr -cd 0-9 || true
}

# step имя лимит_мин образ сеть память "тома" команда...
step() {
  s=$1; lim=$2; shift 2
  say "[$(date +%H:%M)] начинаю: $(label "$s")"
  start_c "$P-$s" "$@"
  watch "$P-$s" "$(label "$s")" "$lim"
}

MARKS=""
# Проверка томов перед каждым шагом (контейнер без сети, тома на чтение): ссылки, особые файлы, метки — всех целей запуска
check() {
  # shellcheck disable=SC2086  # цели — проверенные слова без пробелов
  start_c "$P-check" "$UBUNTU" none 1024 "$MOUNTS_RO" bash /kit/steps/check.sh $TARGETS
  crc=$(wait_c "$P-check" 20); crc=${crc:-1}
  out=$(docker logs "$P-check" 2>&1 | clean | tail -60 || true)
  docker rm "$P-check" >/dev/null 2>&1 || true
  MARKS=" $(printf '%s\n' "$out" | sed -n 's/^MARKS//p' | tail -1) "
  if [ "$crc" = 137 ]; then say "Проверка томов не закончилась за 20 мин. Пришли папку out\\logs."; return 1; fi
  if [ "$crc" != 0 ]; then
    say "Проверка томов нашла то, чего там быть не должно (подложенные ссылки или особые файлы):"
    printf '%s\n' "$out" | grep -v '^MARKS' | sed 's/^/  /' || true
    say "Сборка остановлена. Пришли папку out\\logs."
    return 1
  fi
}
done_mark() { case "$MARKS" in *" $1 "*) return 0 ;; esac; return 1; }

# Общие шаги всех целей: пакеты Ubuntu, исходники, этап 1. Код 1 — шаг не вышел, 2 — проверка томов (стоп всему)
run_shared() {
  check || return 2
  if done_mark fetch-apt; then say "пакеты Ubuntu уже скачаны"; else
    step fetch-apt 30 "$UBUNTU" bridge 1024 "-v $V_FETCH:/f" bash /kit/steps/fetch-apt.sh || return 1
    check || return 2
  fi
  if done_mark fetch; then say "исходники уже скачаны и сверены"; else
    step fetch 60 "$EMSDK" bridge 2048 "-v $V_FETCH:/f" bash /kit/steps/fetch.sh || return 1
    check || return 2
  fi
  if [ "$UNTIL" = fetch ]; then return 0; fi
  if done_mark stage1; then say "этап 1 уже готов"; else
    step stage1 "$STAGE1_LIMIT_MIN" "$UBUNTU" none "$MEM_MB" "-v $V_FETCH:/f:ro -v $V_STAGE1:/w" \
      bash /kit/steps/stage1.sh || return 1
    check || return 2
  fi
}

# Одна цель: ядро и RetroArch в её томах. Код 1 — шаг не вышел (следующая цель ещё может), 2 — проверка томов
run_target() {
  T=$1
  vc=$P-core-$T; vf=$P-front-$T
  check || return 2   # и после неудачной прошлой цели: её шаг мог оставить в томах что угодно
  core_ran=0
  if done_mark "core-$T"; then say "ядро уже готово ($(tname "$T"))"; else
    step core 180 "$EMSDK" none "$MEM_MB" "-v $V_FETCH:/f:ro -v $V_STAGE1:/st:ro -v $vc:/w" \
      bash /kit/steps/core.sh "$T" || return 1
    check || return 2
    core_ran=1
  fi
  # ядро собрано в этом запуске — RetroArch компонуется с ним заново, даже если метка прошлого запуска цела
  if [ "$core_ran" = 0 ] && done_mark "frontend-$T"; then say "итоговые файлы уже готовы ($(tname "$T"))"; else
    step frontend 150 "$EMSDK" none "$MEM_MB" "-v $V_FETCH:/f:ro -v $vc:/c:ro -v $vf:/w" \
      bash /kit/steps/frontend.sh "$T" || return 1
    check || return 2
  fi
}

# Упаковка: один tar из обычных файлов в файловой системе контейнера pack -> docker cp -> /result в раннере
pack() {  # готовые цели (через пробел); у остальных — только логи
  {
    echo "Built $(date -u '+%F %T') UTC with the PC kit v2 (runner + inner containers without docker.sock)."
    echo "Docker: $(docker version --format '{{.Server.Platform.Name}}, engine {{.Server.Version}}' 2>/dev/null | clean)"
    echo "Docker VM: $VM_MEM_MB MB RAM, $VM_CPUS CPUs; limits MEM=${MEM_MB}m CPUS=$CPUS JOBS=$JOBS; LTO_MODE=$LTO_MODE (default = full LTO, as in CI)"
    echo "Images: $RUNNER_IMAGE (runner), $UBUNTU, $EMSDK"
    echo "Targets of this run: $TARGETS"
  } > "$KIT/runner-info.txt"
  cp "$LOGF" "$KIT/runner.log" 2>/dev/null || true
  pargs=""
  for t in $TARGETS; do
    case " $1 " in *" $t "*) pargs="$pargs $t=ok" ;; *) pargs="$pargs $t=logs" ;; esac
  done
  # shellcheck disable=SC2086
  start_c "$P-pack" "$UBUNTU" none 2048 "$MOUNTS_RO" bash /kit/steps/pack.sh $pargs
  prc=$(wait_c "$P-pack" 15); prc=${prc:-1}
  out=$(docker logs "$P-pack" 2>&1 | clean | tail -20 || true)
  sha=$(printf '%s\n' "$out" | sed -n 's/^PACK .*sha256=\([0-9a-f]\{64\}\) .*/\1/p' | tail -1)
  rm -rf /result; mkdir -p /result
  if [ "$prc" != 0 ] || [ -z "$sha" ]; then
    say "Упаковка не удалась (код $prc):"; printf '%s\n' "$out" | sed 's/^/  | /'
    docker rm "$P-pack" >/dev/null 2>&1 || true
    return 1
  fi
  docker cp -q "$P-pack:/out/mkxpz-result.tar" /result/mkxpz-result.tar
  docker rm "$P-pack" >/dev/null 2>&1 || true
  got=$(sha256sum /result/mkxpz-result.tar | cut -d' ' -f1)
  if [ "$got" != "$sha" ]; then say "Сумма архива не совпала: $got, ждали $sha"; rm -f /result/mkxpz-result.tar; return 1; fi
  say "$(printf '%s\n' "$out" | grep '^PACK' | tail -1)"
  say "RESULT sha256=$got bytes=$(wc -c < /result/mkxpz-result.tar | tr -cd 0-9)"
}

main() {
  t0=$(date +%s)
  FREE0=$(free_gb)   # до скачивания образов: их место тоже считается в HOST_FREE_GB
  say "Docker: $(gbs "$VM_MEM_MB") ГБ, $VM_CPUS ядер; сборке: память $(gbs "$MEM_MB") ГБ, задач $JOBS, LTO_MODE=$LTO_MODE"
  tn=""; for t in $TARGETS; do tn="$tn${tn:+, }$(tname "$t")"; done
  say "Собираю: $tn (цели: $TARGETS)"
  # образы — только по digest; качаем, если их нет: повторный запуск не лезет в сеть ради образа
  for i in "$UBUNTU" "$EMSDK"; do
    if ! docker image inspect "$i" >/dev/null 2>&1; then
      say "[$(date +%H:%M)] качаю образ ${i%%@*}"
      if ! docker pull -q "$i" >/dev/null; then
        say "Не получилось скачать образ ${i%%@*} (нет интернета или Docker Hub недоступен). Запусти start.cmd позже."
        say "ИТОГ: не готово"
        return 1
      fi
    fi
  done
  for v in $VOLUMES; do
    if ! docker volume create --label mkxpz=1 "$v" >/dev/null; then
      say "Не получилось создать том Docker $v. Мало места на диске? ИТОГ: не готово"
      return 1
    fi
  done
  status=1; ok=""; bad=""
  if run_shared; then
    if [ "$UNTIL" != all ]; then status=3; else
      for t in $TARGETS; do
        if [ "$HALT" = 1 ]; then bad="$bad $t"; continue; fi
        trc=0; run_target "$t" || trc=$?
        if [ "$trc" = 0 ]; then ok="$ok $t"; continue; fi
        if [ "$trc" = 2 ]; then HALT=1; fi
        bad="$bad $t"
        say "[$(date +%H:%M)] $(tname "$t") не получилась"
      done
      if [ -z "$bad" ]; then status=0; elif [ -n "$ok" ]; then status=4; fi
    fi
  fi
  # не упаковалось (например, файл ядра больше разумного) — хотя бы логи
  if [ -n "$ok" ]; then pack "$ok" || { status=1; ok=""; pack "" || true; }; else pack "" || true; fi
  mins=$(( ($(date +%s) - t0) / 60 ))
  case "$status" in
    0) say "ИТОГ: готово ($tn), этот запуск — $mins мин" ;;
    3) say "ИТОГ: проверка набора до шага $UNTIL прошла, $mins мин" ;;
    4)
      line=""
      for t in $TARGETS; do
        case " $ok " in *" $t "*) r="готова" ;; *) r="нет" ;; esac
        line="$line${line:+, }$(tname "$t") — $r"
      done
      say "ИТОГ: готово не всё: $line; $mins мин" ;;
    *) say "ИТОГ: не готово, $mins мин" ;;
  esac
  return "$status"
}

main 2>&1 | tee -a "$LOGF"
