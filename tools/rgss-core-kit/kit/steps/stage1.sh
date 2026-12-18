#!/bin/bash
# Шаг stage1 (ubuntu:24.04 по digest, БЕЗ СЕТИ). Этап 1 CI: Ruby под WASI -> wasm2c (общий для обеих сборок).
# Исходники (/f) только на чтение; сборка — в своём томе /w (BUILD_PREFIX вместо libretro/build внутри исходников).
# Всё, что Makefile mkxp-z раньше качал сам, уже лежит в /f, проверенное:
#  - git-клоны (ruby, wabt, libyaml, zlib, boost predef) — из своих зеркал /f/mirror (GITHUB=/f/mirror);
#  - picosha2.h — заранее в downloads, поэтому curl не вызывается (CURL=false на всякий случай);
#  - config.guess и config.sub — свои из набора: tool/downloader.rb -e видит файлы и ничего не качает с jsDelivr;
#  - 16 гемов Ruby (bundled gems) — заранее в gems/, downloader их тоже не трогает;
#  - пакеты Ubuntu — из /f/apt (снимок архива на дату, проверенный apt).
. /kit/steps/common.sh
# зеркала локальные: клон из папки — это протокол file, здесь его разрешаем (сети у шага нет)
export GIT_CONFIG_VALUE_1=always
to_log /w/logs/stage1.log
rm -f /w/.ok-stage1   # метку ставит только законченный шаг этого запуска
log "stage1: start (JOBS=$JOBS)"

if [ "${DUMMY:-0}" = 1 ]; then
  mkdir -p /w/build/libretro-stage1
  for i in 1 2 3 4 5 6; do echo "[$i/6] dummy"; say "[$i/6]"; sleep "${DUMMY_SLEEP:-2}"; done
  echo dummy > /w/build/libretro-stage1/dist.zip
  mark_done stage1 /w/.ok-stage1; say "dummy stage1 done"; report_peak; exit 0
fi

# --- пакеты Ubuntu без сети: списки и .deb, скачанные шагом fetch-apt ---------------------------
export DEBIAN_FRONTEND=noninteractive
PKGS="git curl ca-certificates build-essential automake libtool zip universal-ctags ruby patch"
cp /f/apt/ubuntu.sources /etc/apt/sources.list.d/ubuntu.sources
rm -rf /var/lib/apt/lists/* && cp /f/apt/lists/* /var/lib/apt/lists/
mkdir -p /tmp/apt/partial && cp /f/apt/archives/*.deb /tmp/apt/
(cd /tmp/apt && sha256sum -c --quiet /f/apt/debs.sha256)
apt-get install -y -qq --no-download -o Dir::Cache::Archives=/tmp/apt $PKGS >/dev/null
dpkg-query -W git ruby3.2 build-essential automake libtool universal-ctags zip patch | sed 's/^/  /'
say "apt offline ok"

# --- инструменты этапа 1 ----------------------------------------------------------------
check_sha256 /f/tools/wasi-sdk.tar.gz "$(pinned_sha wasi-sdk.tar.gz)"
check_sha256 /f/tools/binaryen.tar.gz "$(pinned_sha binaryen.tar.gz)"
mkdir -p /opt/wasi-sdk /opt/binaryen
tar -xzf /f/tools/wasi-sdk.tar.gz -C /opt/wasi-sdk --strip-components=1 --no-same-owner
tar -xzf /f/tools/binaryen.tar.gz -C /opt/binaryen --strip-components=1 --no-same-owner

B=/w/build
D=$B/downloads
cd /f/src/mkxp-z/libretro
MK=(make BUILD_PREFIX="$B" GITHUB=/f/mirror CURL=false WASI_SDK=/opt/wasi-sdk WASM_OPT=/opt/binaryen/bin/wasm-opt)

# 1) клон Ruby из зеркала и заплатки mkxp-z (цель Makefile, которая это делает)
"${MK[@]}" "$D/ruby/configure.ac"
# 2) подкладываем то, что Ruby иначе скачал бы при сборке (только если файла ещё нет: повторный запуск)
place() {  # откуда куда сумма
  if [ ! -f "$2" ]; then cp "$1" "$2"; fi
  [ ! -L "$2" ] || die "$2 is a symlink"
  check_sha256 "$2" "$3"
}
place /kit/gnu/config.guess "$D/ruby/tool/config.guess" "$(pinned_sha config.guess)"
place /kit/gnu/config.sub "$D/ruby/tool/config.sub" "$(pinned_sha config.sub)"
chmod 755 "$D/ruby/tool/config.guess" "$D/ruby/tool/config.sub"
for g in /f/gems/*.gem; do place "$g" "$D/ruby/gems/$(basename "$g")" "$(pinned_sha "$(basename "$g")")"; done
mkdir -p "$D/picosha2"
place /f/dl/picosha2.h "$D/picosha2/picosha2.h" "$(pinned_sha picosha2.h)"
say "offline inputs placed"

# 3) сам этап 1, как в CI; счётчик шагов здесь не ninja, поэтому раннер показывает только время и память
"${MK[@]}" -j"$JOBS"
ls -la "$B/libretro-stage1"

# config.guess/config.sub в Ruby остались нашими (downloader не заменил их скачанными)
check_sha256 "$D/ruby/tool/config.guess" "$(pinned_sha config.guess)"
check_sha256 "$D/ruby/tool/config.sub" "$(pinned_sha config.sub)"
grep -q 'config.guess already exists' /w/logs/stage1.log || die "downloader did not report the local config.guess"
(cd "$B/libretro-stage1" && find . -type f -exec sha256sum {} + | sort -k2) > /w/stage1-outputs.sha256
mark_done stage1 /w/.ok-stage1
log "stage1: done"
say "stage1 done"
report_peak
