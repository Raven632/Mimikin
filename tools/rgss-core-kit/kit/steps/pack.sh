#!/bin/bash
# Шаг pack (ubuntu:24.04 по digest, без сети, все тома ТОЛЬКО НА ЧТЕНИЕ). Собирает результат в ОДИН tar
# из обычных файлов: без ссылок, без устройств, с короткими безопасными именами. Tar лежит в файловой
# системе этого контейнера (/out), не в томе; раннер забирает его docker cp, run.ps1 распаковывает сам,
# отказываясь от ссылок и путей с .. или от корня.
#   pack.sh цель=ok|logs...     например: pack.sh jspi=ok unthreaded=logs
#     ok   — ядро цели (в папку <цель>/), лицензии, VERSIONS, BUILD-INFO и логи
#     logs — только логи цели (её сборка не дошла до конца)
#   Логи общих шагов (пакеты, исходники, этап 1) и раннера — всегда.
. /kit/steps/common.sh
[ $# -gt 0 ] || die "usage: pack.sh unthreaded|threaded|jspi=ok|logs..."
MAXLOG=$((30 * 1024 * 1024))   # хвост лога; ninja -v у ядра даёт десятки мегабайт
# Размеры — по stat, до копирования: разреженный файл в томе занимает килобайты, а cat выдал бы гигабайты
# (их пишут слой pack, раннер и %TEMP% на диске Windows). Настоящее ядро — около 42 МБ.
MAXOUT=$((256 * 1024 * 1024))  # js и wasm
MAXLIC=$((2 * 1024 * 1024))    # один текст лицензии
MAXTAR=$((700 * 1024 * 1024))  # весь архив
S=/out/stage
rm -rf /out; mkdir -p "$S/logs"

# путь — обычный файл (или папка), и ни одна его часть не ссылка; томы только на чтение, писать в них некому
plain_file() { [ -f "$1" ] && [ ! -L "$1" ] && [ "$(realpath -e -- "$1")" = "$1" ]; }
plain_dir() { [ -d "$1" ] && [ ! -L "$1" ] && [ "$(realpath -e -- "$1")" = "$1" ]; }
safe_name() { printf '%s' "$1" | tr -c 'A-Za-z0-9._+-' '_' | sed 's/^[.]*//' | cut -c1-90; }
copy_plain() {  # откуда куда наибольший_размер
  plain_file "$1" || { echo "skip, not a plain file: $(safe_name "$1")"; return 1; }
  [ "$(stat -c %s -- "$1")" -le "$3" ] || { echo "skip, too big: $(safe_name "$1")"; return 1; }
  cat -- "$1" > "$2"
}

# логи шагов: только известные имена (сторонний код мог насоздавать в logs сколько угодно файлов, aux.log и т. п.)
copy_log() {  # путь в /v
  plain_dir "/v/${1%/*}" || return 0
  plain_file "/v/$1" || return 0
  tail -c "$MAXLOG" -- "/v/$1" > "$S/logs/${1##*/}"
}
for f in fetch/logs/fetch-apt.log fetch/logs/fetch.log stage1/logs/stage1.log; do copy_log "$f"; done
[ -f /kit/runner.log ] && cp /kit/runner.log "$S/logs/runner.log"

for a in "$@"; do
  T=${a%%=*}; MODE=${a#*=}
  case "$T" in unthreaded|threaded|jspi) ;; *) die "unknown target $T" ;; esac
  case "$MODE" in ok|logs) ;; *) die "unknown mode $MODE" ;; esac
  copy_log "core-$T/logs/core-$T.log"
  copy_log "front-$T/logs/frontend-$T.log"
  [ "$MODE" = ok ] || continue
  o=$S/$T
  mkdir -p "$o/LICENSES"
  copy_plain "/v/front-$T/ra-$T/mkxp-z_libretro.js" "$o/mkxp-z_libretro.js" "$MAXOUT" || die "no mkxp-z_libretro.js ($T)"
  copy_plain "/v/front-$T/ra-$T/mkxp-z_libretro.wasm" "$o/mkxp-z_libretro.wasm" "$MAXOUT" || die "no mkxp-z_libretro.wasm ($T)"
  # лицензии — из тома fetch (чистые исходники, собраны до сборки) и тексты рантайма из набора
  plain_dir /v/fetch/licenses || die "licenses dir is not plain"
  find /v/fetch/licenses -maxdepth 1 -type f -print0 | while IFS= read -r -d '' f; do
    copy_plain "$f" "$o/LICENSES/$(safe_name "$(basename "$f")")" "$MAXLIC" || true
  done
  cp /kit/VERSIONS.txt "$o/VERSIONS.txt"
  {
    cat /kit/runner-info.txt
    case "$T" in
      jspi) echo "Target: jspi = build 3 (build 2 + game files wait for the network without stopping the page; VERSIONS.txt, BUILD 3)" ;;
      unthreaded) echo "Target: unthreaded = build 2" ;;
      *) echo "Target: $T" ;;
    esac
    echo "Sources, tools and flags: VERSIONS.txt (pins: the kit's kit/pins.txt, kit/files.sha256, kit/requirements.txt)."
    if plain_file /v/fetch/FETCH-INFO.txt; then echo "Fetch:"; sed 's/^/  /' /v/fetch/FETCH-INFO.txt | tr -cd '\11\12\40-\176'; fi
    echo "sha256:"
    (cd "$o" && sha256sum mkxp-z_libretro.js mkxp-z_libretro.wasm | sed 's/^/  /')
  } > "$o/BUILD-INFO.txt"
done

cd "$S"
used=$(du -sb --apparent-size . | cut -f1)
[ "$used" -le "$MAXTAR" ] || die "result too big: $used bytes"
tar --format=ustar --numeric-owner --owner=0 --group=0 --mode='a+rX,u+w,go-w' -cf /out/mkxpz-result.tar -- *
# самопроверка: в архиве только обычные файлы и папки
types=$(tar -tvf /out/mkxpz-result.tar | cut -c1 | sort -u | tr -d '\n')
case "$types" in -|d-|-d|d) ;; *) die "tar has entries of type '$types'" ;; esac
say "PACK files=$(tar -tf /out/mkxpz-result.tar | grep -vc '/$') sha256=$(sha256sum /out/mkxpz-result.tar | cut -d' ' -f1) bytes=$(stat -c %s /out/mkxpz-result.tar)"
