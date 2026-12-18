#!/bin/bash
# Шаг frontend (emscripten/emsdk по digest, БЕЗ СЕТИ). RetroArch + ядро -> mkxp-z_libretro.{js,wasm}.
# RetroArch собирается внутри своего дерева, поэтому дерево копируется в свой том /w (без .git, без git archive).
# Порт zlib для emscripten (-s USE_ZLIB=1) заранее скачан шагом fetch и проверен (sha256 и sha512 из emscripten),
# здесь он кладётся в кэш портов так же, как его распаковал бы сам emscripten.
# Цель jspi (сборка 3) — флаги сборки 2, плюс наша заплатка Makefile.emscripten (kit/patches) и два своих файла (kit/jspi):
# чтение файла игры, которого ещё нет у страницы, ждёт его без остановки страницы (JSPI). Всё — с wasm-SjLj.
. /kit/steps/common.sh
T=${1:?unthreaded|threaded|jspi}
to_log /w/logs/frontend-$T.log
rm -f /w/.ok-frontend-$T   # метку ставит только законченный шаг этого запуска
log "frontend $T: start (JOBS=$JOBS)"

if [ "${DUMMY:-0}" = 1 ]; then
  mkdir -p /w/ra-$T
  for i in 1 2 3 4; do echo "dummy $i"; sleep "${DUMMY_SLEEP:-2}"; done
  printf 'console.log("dummy");\n' > /w/ra-$T/mkxp-z_libretro.js
  printf '\0asm\1\0\0\0' > /w/ra-$T/mkxp-z_libretro.wasm
  mark_done frontend /w/.ok-frontend-$T; say "dummy frontend done"; report_peak; exit 0
fi

if [ "$T" = threaded ]; then
  flags='HAVE_THREADS=1 PROXY_TO_PTHREAD=1 HAVE_AUDIOWORKLET=1 HAVE_RWEBAUDIO=0 HAVE_AL=0 HAVE_WASMFS=1 HAVE_EXTRA_WASMFS=1'
else
  # Сборка 2. Без OpenAL: в Makefile.emscripten HAVE_AL=1 без PROXY_TO_PTHREAD включает ASYNC=1, то есть полный
  # Asyncify на весь модуль (рывки и нагрев на iPhone). Звук идёт через rwebaudio, ожидание звука — через смену
  # тайминга главного цикла (EMSCRIPTEN_AUDIO_FAKE_BLOCK), как в однопоточной сборке RetroArch по умолчанию.
  # ASYNC и MIN_ASYNC — явно 0, чтобы Asyncify не вернулся ни из окружения, ни из умолчаний.
  # Без сети: http, сокеты, netplay, сетевые команды, онлайн-обновления, облако, RetroAchievements и Discord
  # собираются только внутри HAVE_NETWORKING (Makefile.common); перевод (HAVE_TRANSLATE) и сетевой лог
  # (HAVE_NETLOGGER) стоят вне этого блока, поэтому выключены отдельно.
  flags='HAVE_THREADS=0 PROXY_TO_PTHREAD=0 HAVE_AUDIOWORKLET=0 HAVE_RWEBAUDIO=1 HAVE_AL=0 ASYNC=0 MIN_ASYNC=0'
  flags="$flags ALLOW_AUDIO_BUSYWAIT=0 HAVE_WASMFS=0 HAVE_EXTRA_WASMFS=0"
  flags="$flags HAVE_NETWORKING=0 HAVE_NETPLAYDISCOVERY=0 HAVE_NETLOGGER=0 HAVE_CHEEVOS=0 HAVE_DISCORD=0"
  flags="$flags HAVE_CLOUDSYNC=0 HAVE_TRANSLATE=0"
fi
# Сборка 3: всё как в сборке 2, плюс блок MIMIKIN_JSPI заплатки (-sJSPI, обёртка чтения, своя JS-библиотека)
if [ "$T" = jspi ]; then flags="$flags MIMIKIN_JSPI=1"; fi

core=/c/build-$T/mkxp-z_libretro.a
[ -f /c/.ok-core-$T ] || die "core $T missing"
[ "$(realpath -e "$core")" = "$core" ] && [ -f "$core" ] || die "core archive is not a plain file"

# Свои файлы сборки 3 — их sha256 здесь, а не в kit/files.sha256: тот файл входит в отпечаток каждого шага, и новая строка в
# нём отправила бы заново скачивание (~5 ГБ) и этап 1, которым до этих файлов дела нет. Здесь суммы входят только в отпечаток
# этого шага (kit_fp берёт текст шага)
JSPI_FILES='f663ef65245d20178590145c76dd25ef90145cd2cc7b40dfd0c8d0bee41a8422 patches/retroarch-1.22.2-jspi.patch
3c8ded3fca6a6415218ec1002c3e67238bf6508bb7050a9eacfd674492e15f88 jspi/mimikin_lazy_wrap.c
8ec6543f0f9d74d08a3b0e31ebd92da258db439319ee689c26a7ec4846453ddb jspi/library_mimikin_lazy.js'

# своя копия дерева RetroArch. make не пересобирает объектники при смене флагов, поэтому собранные раньше идут в дело,
# только если копию делала эта же версия шага: метка дерева — отпечаток шага (kit_fp: флаги из этого файла, коммит
# из pins.txt, образ emsdk, ядро и всё до него; у jspi заплатка и свои файлы — через их sha256 в JSPI_FILES выше). Отпечаток
# другой — дерево с объектниками стирается и копируется заново само, без FRESH=1 (FRESH=1 — заново всегда)
ra=/w/ra-$T
rfp=$(kit_fp frontend)
if [ "${FRESH:-0}" = 1 ] || [ "$(head -c 100 "$ra/.kit-setup" 2>/dev/null)" != "$rfp" ]; then
  log "frontend $T: fresh RetroArch tree"
  rm -rf "$ra"; mkdir -p "$ra"
  tar -C /f/src/retroarch --exclude=./.git -cf - . | tar -C "$ra" -xf - --no-same-owner
  if [ "$T" = jspi ]; then
    # свои файлы — ровно те, что закреплены в JSPI_FILES (их суммы входят в отпечаток шага); заплатка ложится только на
    # чистое дерево v1.22.2 (--forward: второй раз не ляжет); метка дерева — после неё, иначе прерванный здесь запуск
    # продолжил бы на дереве без заплатки
    while read -r sum f; do check_sha256 "/kit/$f" "$sum"; done <<< "$JSPI_FILES"
    patch -d "$ra" -p1 --forward --no-backup-if-mismatch < /kit/patches/retroarch-1.22.2-jspi.patch || die "jspi patch does not apply"
    cp /kit/jspi/mimikin_lazy_wrap.c /kit/jspi/library_mimikin_lazy.js "$ra/emscripten/"
  fi
  echo "$rfp" > "$ra/.kit-setup"
else
  log "frontend $T: same step fingerprint, reusing objects"
fi
cp "$core" "$ra/libretro_emscripten.a"

# порт zlib: распакованный архив и метка с адресом — emscripten считает порт готовым и в сеть не идёт
PORTS=$(em-config PORTS)
check_sha256 /f/ports/zlib-port-v1.3.1.tar.gz "$(pinned_sha zlib-port-v1.3.1.tar.gz)"
rm -rf "$PORTS/zlib"; mkdir -p "$PORTS/zlib"
tar -xzf /f/ports/zlib-port-v1.3.1.tar.gz -C "$PORTS/zlib" --no-same-owner
echo "https://github.com/madler/zlib/archive/refs/tags/v1.3.1.tar.gz" > "$PORTS/zlib/.emscripten_url"

cd "$ra"
# число параллельных ThinLTO-задач wasm-ld (каждая держит свой модуль в памяти)
export EMCC_CFLAGS="-Wl,--thinlto-jobs=${THINLTO_JOBS:-1}"
# jspi: setjmp/longjmp — инструкциями исключений wasm, а не через JS (invoke_*): JSPI не останавливается через кадры JS.
# Для каждого вызова emcc (объектники RetroArch и компоновка), как у ядра в шаге core
if [ "$T" = jspi ]; then EMCC_CFLAGS="$EMCC_CFLAGS -sSUPPORT_LONGJMP=wasm"; fi
# shellcheck disable=SC2086
emmake make -j"$JOBS" -f Makefile.emscripten LIBRETRO=mkxp-z $flags
ls -la mkxp-z_libretro.js mkxp-z_libretro.wasm
if grep -q 'retrieving port' /w/logs/frontend-$T.log; then die "emscripten tried to download a port"; fi
# сборка 2 обещает ядро без Asyncify и без сети — проверяем итоговую обвязку, а не только флаги
if [ "$T" = unthreaded ] || [ "$T" = jspi ]; then
  for s in asyncify_start_unwind ___syscall_socket emscripten_async_wget; do
    if grep -q "$s" mkxp-z_libretro.js; then die "$T result still has $s"; fi
  done
fi
# Сборка 3: JSPI ровно там, где задумано. Иначе ядро упадёт у человека, а не здесь
#  - ни одного invoke_* (JS-SjLj): через такой кадр JS остановиться нельзя;
#  - останавливается только mimikin_lazy_wait (isAsync), и обёртка чтения на месте (импорт mimikin_lazy_need);
#  - promising — main и emscripten_mainloop; кадр цикла — через нашу emscripten_set_main_loop (LZ.call)
if [ "$T" = jspi ]; then
  node - mkxp-z_libretro.js <<'CHECK_JS' || die "jspi result check failed"
const js = require('fs').readFileSync(process.argv[2], 'utf8');
const bad = [];
const inv = [...new Set(js.match(/invoke_[a-z]+/g) || [])];
if (inv.length) bad.push(`JS setjmp frames: ${inv.join(' ')}`);
if (!/new WebAssembly\.Suspending\(/.test(js) || !/WebAssembly\.promising\(/.test(js)) bad.push('no WebAssembly.Suspending / promising');
const imp = /var wasmImports\s*=\s*\{([^}]*)\}/.exec(js);
const values = imp ? imp[1].split(',').map((e) => e.split(':')[1]) : [];
const tagged = new Set([...js.matchAll(/([\w$]+)\.isAsync\s*=\s*true/g)].map((m) => m[1]));
const suspending = values.filter((v) => tagged.has(v));
if (suspending.join() !== '_mimikin_lazy_wait') bad.push(`suspending imports: ${suspending.join(' ') || 'none'}`);
for (const n of ['_mimikin_lazy_need', '_mimikin_lazy_resumed']) if (!values.includes(n)) bad.push(`import ${n} missing (wrap not linked)`);
if (/importPattern\s*=\s*\/\^\((?!invoke_\.\*\|__asyncjs__\.\*\))/.test(js)) bad.push('unexpected importPattern');
const ex = /exportPattern\s*=\s*\/\^\(([^)]*)\)\$\//.exec(js);
const exports = ex ? ex[1].split('|') : [];
for (const n of ['main', 'emscripten_mainloop']) if (!exports.includes(n)) bad.push(`export ${n} not promising`);
if (!/setMainLoop\(\(\)\s*=>\s*LZ\.call\(/.test(js)) bad.push('main loop not through LZ.call');
if (!/registerPreMainLoop\(\(\)\s*=>\s*!LZ\.busy/.test(js)) bad.push('no frame gate');
if (!/function MainLoop_runner\(/.test(js)) bad.push('no MainLoop_runner (the page paces the loop by this name)');
if (bad.length) { console.log('JSPI check: ' + bad.join('; ')); process.exit(1); }
console.log(`JSPI check ok: promising ${exports.join(',')}; suspending ${suspending.join(',')}`);
CHECK_JS
fi
mark_done frontend /w/.ok-frontend-$T
log "frontend $T: done"
say "frontend done"
report_peak
