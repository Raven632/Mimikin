#!/bin/bash
# Шаг core (emscripten/emsdk по digest, БЕЗ СЕТИ). Этап 2 CI: ядро mkxp-z_libretro.a (meson + ninja).
# Исходники mkxp-z с подпроектами (/f) и результат этапа 1 (/st) — только на чтение, сборка — в своём томе /w.
# Подпроекты уже скачаны шагом fetch, поэтому --wrap-mode=nodownload; meson/ninja/cmake — колёса из /f/pip по хешам.
. /kit/steps/common.sh
T=${1:?unthreaded|threaded|jspi}
to_log /w/logs/core-$T.log
rm -f /w/.ok-core-$T   # метку ставит только законченный шаг этого запуска
log "core $T: start (JOBS=$JOBS LTO_MODE=$LTO_MODE)"

if [ "${DUMMY:-0}" = 1 ]; then
  mkdir -p /w/build-$T
  for i in $(seq 1 10); do echo "[$i/10] dummy"; say "[$i/10]"; sleep "${DUMMY_SLEEP:-2}"; done
  echo "dummy core" > /w/build-$T/mkxp-z_libretro.a
  mark_done core /w/.ok-core-$T; say "dummy core done"; report_peak; exit 0
fi

[ -f /st/.ok-stage1 ] || die "stage1 missing"
python3 -m pip install -q --no-index --find-links /f/pip --require-hashes --no-deps -r /kit/requirements.txt
export PATH=/usr/local/bin:$PATH
meson --version; ninja --version; cmake --version | head -1; emcc --version | head -1

threaded=false; [ "$T" = threaded ] && threaded=true
# jspi (сборка 3): та же библиотека ядра, но setjmp/longjmp — инструкциями исключений wasm (wasm-SjLj), а не через JS
# (invoke_*): через кадр JS стек JSPI не остановится. Флаг нужен и компиляции, и компоновке; EMCC_CFLAGS читает каждый
# вызов emcc — и meson, и подпроекты cmake (FluidSynth). Исключения C++ как были: mkxp-z для emscripten — -fno-exceptions
if [ "$T" = jspi ]; then export EMCC_CFLAGS=-sSUPPORT_LONGJMP=wasm; fi
case "$LTO_MODE" in
  default) lto_args=(-Db_lto=true) ;;
  # meson 1.3 не пускает b_lto_mode=thin с компоновщиком ld.wasm, поэтому флаг ThinLTO даём напрямую
  thin) lto_args=(-Db_lto=false -Dc_args=-flto=thin -Dcpp_args=-flto=thin) ;;
  off) lto_args=(-Db_lto=false) ;;
  *) die "LTO_MODE: default|thin|off" ;;
esac

cross=/tmp/cross.ini
cat > $cross <<EOF
[binaries]
c = 'emcc'
cpp = 'em++'
ar = 'emar'
cmake = 'cmake'
[host_machine]
system = 'emscripten'
cpu_family = 'wasm32'
cpu = 'wasm32'
endian = 'little'
[properties]
cmake_toolchain_file = '/tmp/em-toolchain.cmake'
EOF
# Обёртка над Emscripten.cmake. FluidSynth ищет gcem через find_path(... PATHS ${CMAKE_SOURCE_DIR}/gcem/include),
# а Emscripten.cmake ставит CMAKE_FIND_ROOT_PATH_MODE_INCLUDE=ONLY: поиск идёт только внутри sysroot emscripten,
# gcem рядом с исходниками не находится, и FindGCEM.cmake лезет за архивом в сеть (у CI сеть есть, у нас — нет).
# Путь к gcem, который положил шаг fetch (тот же коммит, что ждёт FindGCEM.cmake), задаём заранее: find_path
# с уже заданной переменной не ищет. Остальные подпроекты эту переменную не читают.
GCEM_INC=/f/src/mkxp-z/subprojects/fluidsynth/gcem/include
[ -f "$GCEM_INC/gcem.hpp" ] || die "gcem.hpp missing in the fetch volume"
printf '%s\n' \
  "include(\"$(em-config EMSCRIPTEN_ROOT)/cmake/Modules/Platform/Emscripten.cmake\")" \
  "set(GCEM_INCLUDE_DIR \"$GCEM_INC\" CACHE PATH \"gcem from the fetch step\")" > /tmp/em-toolchain.cmake
cat $cross /tmp/em-toolchain.cmake

bd=/w/build-$T
# путь к этапу 1 — штатная опция mkxp-z (libretro_stage1_path), вместо libretro/build внутри исходников
setup=(meson setup "$bd" /f/src/mkxp-z --cross-file $cross --wrap-mode=nodownload --buildtype release "${lto_args[@]}"
  -Dlibretro=true -Dlibretro_save_states=true -Demscripten_threaded=$threaded
  -Dlibretro_stage1_path=/st/build/libretro-stage1)
# Прерванную сборку продолжаем в той же папке (ninja доделает остальное), только если она настроена теми же
# аргументами meson из тех же исходников и того же этапа 1 (отпечаток в .kit-setup); иначе папку — заново.
sfp=$( { printf '%s\n' "${setup[@]}"; echo "EMCC_CFLAGS=${EMCC_CFLAGS:-}"; cat $cross /tmp/em-toolchain.cmake; kit_fp stage1; } | sha256sum | cut -d' ' -f1)
if [ "${RESUME:-1}" = 1 ] && [ -f "$bd/build.ninja" ] && [ "$(head -c 100 "$bd/.kit-setup" 2>/dev/null)" = "$sfp" ]; then
  log "resume in $bd"
else
  rm -rf "$bd"
  "${setup[@]}"
  echo "$sfp" > "$bd/.kit-setup"
fi
# CONFIGURE_ONLY=1 — только meson setup (проверка набора без компиляции)
if [ "${CONFIGURE_ONLY:-0}" = 1 ]; then say "configure only: ok"; report_peak; exit 0; fi
cd "$bd"
# подробный вывод — в лог, раннеру — только счётчик [n/m]
ninja -v -j"$JOBS" 2>&1 | tee >(grep --line-buffered -o '^\[[0-9]*/[0-9]*\]' >&3)
ls -la mkxp-z_libretro.a
mark_done core /w/.ok-core-$T
log "core $T: done"
say "core done"
report_peak
