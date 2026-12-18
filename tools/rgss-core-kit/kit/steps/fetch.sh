#!/bin/bash
# Шаг fetch (emscripten/emsdk по digest, СЕТЬ ЕСТЬ). Скачивает и сверяет всё, что нужно сборке, в том fetch (/f).
# Дальше этот том подключается к шагам сборки только на чтение, и сеть им уже не нужна.
# Здесь работает только свой код, git, curl, pip и meson (скачивание подпроектов). Код зависимостей не запускается:
# ни make, ни cmake, ни скрипты из скачанного.
#  - git: только по коммиту (init + fetch <коммит> + checkout <коммит>), коммит сверяется с kit/pins.txt;
#  - архивы и файлы: sha256 из kit/files.sha256;
#  - pip: --require-hashes (kit/requirements.txt);
#  - mkxp-z: пин 5cd3203 + два исправления rgssad.cpp (cherry-pick) + своя заплатка kit/patches/mkxp-z-no-gmgsx.patch
#    (ядро без вшитого звукового шрифта GMGSx.sf2), итоговое дерево сверяется.
. /kit/steps/common.sh
to_log /f/logs/fetch.log

if [ "${DUMMY:-0}" = 1 ]; then
  mkdir -p /f/src/mkxp-z /f/src/retroarch /f/licenses
  echo "dummy license" > /f/licenses/dummy.LICENSE.txt
  echo "int main(){}" > /f/src/mkxp-z/main.c
  mark_done fetch /f/.ok-fetch; say "dummy fetch done"; exit 0
fi

WASI_SDK_URL=https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-30/wasi-sdk-30.0-x86_64-linux.tar.gz
BINARYEN_URL=https://github.com/WebAssembly/binaryen/releases/download/version_126/binaryen-version_126-x86_64-linux.tar.gz
PICOSHA2_URL=https://raw.githubusercontent.com/okdshin/PicoSHA2/161cb3fc4170fa7a3eca9e582cebd27cc4d1fe29/picosha2.h
ZLIB_PORT_URL=https://github.com/madler/zlib/archive/refs/tags/v1.3.1.tar.gz
# sha512 порта zlib из emscripten 4.0.8 (tools/ports/zlib.py): сверяем, что образ ждёт тот же архив
ZLIB_PORT_SHA512=8c9642495bafd6fad4ab9fb67f09b268c69ff9af0f4f20cf15dfc18852ff1f312bd8ca41de761b3f8d8e90e77d79f2ccacd3d4c5b19e475ecf09d021fdfe9088
# mkxp-z после двух cherry-pick (автор коммитов сохраняется, коммитер и дата — свои, постоянные)
MKXPZ_FIXED_TREE=a80220badd19cfcda0a260d76ed04653d9fa6494
MKXPZ_FIXED_COMMIT=2a6e4be5ba2b993993c754da63470c42992ed353
# и после своей заплатки (с сборки 3): без вшитого GMGSx.sf2. Сумма заплатки — здесь, в тексте шага, поэтому входит в его
# отпечаток (kit_fp); автор, коммитер и дата постоянные — id коммита воспроизводим
NOGM_PATCH_SHA256=1985e60b05e9ff127c2806f494c663843bd74d061c820a6a8bda33ad9eaa7daf
NOGM_DATE=2026-12-12T00:00:00+0000
MKXPZ_BUILD_TREE=958c34a5d1b069f3ed64523b08908b73eae44da6
MKXPZ_BUILD_COMMIT=cf66e2b7d4e99364ec3386caa0e850ecd8b4d10c
GEMS="minitest-5.20.0 power_assert-2.0.3 rake-13.1.0 test-unit-3.6.1 rexml-3.4.4 rss-0.3.1 net-ftp-0.3.4 net-imap-0.4.21
      net-pop-0.1.2 net-smtp-0.5.1 matrix-0.4.2 prime-0.1.2 rbs-3.4.0 typeprof-0.21.9 debug-1.9.2 racc-1.7.3"

log "fetch: start"
rm -rf /f/.ok-fetch /f/src /f/mirror /f/tools /f/dl /f/gems /f/ports /f/pip /f/licenses /f/FETCH-INFO.txt
mkdir -p /f/src /f/mirror /f/tools /f/dl /f/gems /f/ports /f/pip /f/licenses

# --- файлы по sha256 -------------------------------------------------------------------
download() {  # адрес имя-в-files.sha256 куда
  local sum; sum=$(pinned_sha "$2"); [ -n "$sum" ] || die "no sha256 for $2 in files.sha256"
  curl -fsSL --proto '=https' --retry 3 --retry-delay 5 -o "$3.part" "$1"
  check_sha256 "$3.part" "$sum"
  mv "$3.part" "$3"
  log "ok $2 $sum"
}
download "$WASI_SDK_URL" wasi-sdk.tar.gz /f/tools/wasi-sdk.tar.gz
download "$BINARYEN_URL" binaryen.tar.gz /f/tools/binaryen.tar.gz
download "$PICOSHA2_URL" picosha2.h /f/dl/picosha2.h
download "$ZLIB_PORT_URL" zlib-port-v1.3.1.tar.gz /f/ports/zlib-port-v1.3.1.tar.gz
[ "$(sha512sum /f/ports/zlib-port-v1.3.1.tar.gz | cut -d' ' -f1)" = "$ZLIB_PORT_SHA512" ] || die "zlib port sha512 mismatch"
grep -q "$ZLIB_PORT_SHA512" /emsdk/upstream/emscripten/tools/ports/zlib.py || die "emsdk image expects another zlib port"
for g in $GEMS; do download "https://rubygems.org/downloads/$g.gem" "$g.gem" "/f/gems/$g.gem"; done
say "files ok"

# --- pip: колёса по хешам; meson нужен здесь же, чтобы скачать подпроекты ---------------------
python3 -m pip download -q --require-hashes --only-binary=:all: --no-deps -r /kit/requirements.txt -d /f/pip
python3 -m pip install -q --no-index --find-links /f/pip --require-hashes --no-deps -r /kit/requirements.txt
(cd /f/pip && sha256sum *.whl) | tee /f/pip/wheels.sha256
export PATH=/usr/local/bin:$PATH
[ "$(meson --version)" = 1.3.2 ] || die "meson version"
say "pip ok"

# --- git: только по коммиту -------------------------------------------------------------
pins() { grep -v '^#' /kit/pins.txt | awk 'NF == 5'; }

getpin() {  # папка адрес коммит глубина [bare]
  local dir=$1 url=$2 commit=$3 depth=$4 bare=${5:-}
  rm -rf "$dir"; mkdir -p "$(dirname "$dir")"
  if [ "$bare" = bare ]; then git init -q --bare "$dir"; else git init -q "$dir"; fi
  git -C "$dir" remote add origin "$url"
  git -C "$dir" fetch -q --no-tags --depth "$depth" origin "$commit"
  [ "$(git -C "$dir" rev-parse FETCH_HEAD)" = "$commit" ] || die "$url: got $(git -C "$dir" rev-parse FETCH_HEAD), pin $commit"
  [ "$(git -C "$dir" cat-file -t "$commit")" = commit ] || die "$url: $commit is not a commit"
  if [ "$bare" != bare ]; then
    git -C "$dir" checkout -q --detach "$commit"
    [ "$(git -C "$dir" rev-parse HEAD)" = "$commit" ] || die "$dir: HEAD is not $commit"
  fi
  log "ok git $url $commit"
}

# основные исходники
while read -r kind name url ref commit; do
  if [ "$kind" = main ]; then getpin "/f/src/$name" "$url" "$commit" 1; fi
done < <(pins)
# подмодуль mkxp-z в демо указывает на тот же пин
MKXPZ_PIN=$(pins | awk '$1 == "main" && $2 == "mkxp-z" {print $5}')
DEMO_PIN=$(pins | awk '$1 == "main" && $2 == "demo" {print $5}')
link=$(git -C /f/src/demo ls-tree "$DEMO_PIN" mkxp-z | awk '$2 == "commit" {print $3}')
[ "$link" = "$MKXPZ_PIN" ] || die "demo submodule mkxp-z is $link, pin $MKXPZ_PIN"

# два исправления rgssad.cpp от автора форка (a51febb2, 334092c3) поверх пина: cherry-pick по порядку строк pins.txt.
# Глубина 2 — нужен родитель, чтобы git взял именно изменения коммита.
while read -r kind name url ref commit; do
  [ "$kind" = fix ] || continue
  git -C /f/src/mkxp-z fetch -q --no-tags --depth 2 origin "$commit"
  [ "$(git -C /f/src/mkxp-z rev-parse FETCH_HEAD)" = "$commit" ] || die "fix $commit not fetched"
  GIT_COMMITTER_NAME="mkxp-z kit" GIT_COMMITTER_EMAIL="kit@localhost" GIT_COMMITTER_DATE="2026-12-06T00:00:00+0000" \
    git -C /f/src/mkxp-z cherry-pick -x "$commit" >/dev/null
  log "ok cherry-pick $commit"
done < <(pins)
[ "$(git -C /f/src/mkxp-z rev-parse 'HEAD^{tree}')" = "$MKXPZ_FIXED_TREE" ] || die "mkxp-z tree after fixes differs"
[ -z "$(git -C /f/src/mkxp-z status --porcelain)" ] || die "mkxp-z work tree not clean"
log "mkxp-z fixes: $(git -C /f/src/mkxp-z rev-parse HEAD) (expected $MKXPZ_FIXED_COMMIT), tree $MKXPZ_FIXED_TREE"

# Своя заплатка: ядро без вшитого GMGSx.sf2 (автор и происхождение неизвестны, kit/patches/mkxp-z-no-gmgsx.patch). MIDI
# играет звуковой шрифт, который ядру даёт страница (midiSoundFont в mkxp.json); без него MIDI молчит, как у mkxp-z для ПК.
# Коммитом, как правки выше: рабочая копия остаётся чистой (её сверяют ниже), дерево сверяется
check_sha256 /kit/patches/mkxp-z-no-gmgsx.patch "$NOGM_PATCH_SHA256"
git -C /f/src/mkxp-z apply --index /kit/patches/mkxp-z-no-gmgsx.patch
GIT_AUTHOR_NAME="mkxp-z kit" GIT_AUTHOR_EMAIL="kit@localhost" GIT_AUTHOR_DATE="$NOGM_DATE" \
  GIT_COMMITTER_NAME="mkxp-z kit" GIT_COMMITTER_EMAIL="kit@localhost" GIT_COMMITTER_DATE="$NOGM_DATE" \
  git -C /f/src/mkxp-z commit -q -m "Build the libretro core without the built-in GMGSx.sf2 sound font"
[ "$(git -C /f/src/mkxp-z rev-parse 'HEAD^{tree}')" = "$MKXPZ_BUILD_TREE" ] || die "mkxp-z tree after the kit patch differs"
[ -z "$(git -C /f/src/mkxp-z status --porcelain)" ] || die "mkxp-z work tree not clean after the kit patch"
[ ! -e /f/src/mkxp-z/assets/GMGSx.sf2 ] || die "GMGSx.sf2 still in mkxp-z"
log "mkxp-z: $(git -C /f/src/mkxp-z rev-parse HEAD) (expected $MKXPZ_BUILD_COMMIT), tree $MKXPZ_BUILD_TREE"
git -C /f/src/mkxp-z diff --stat "$MKXPZ_PIN" HEAD
say "main sources ok"

# зеркала для этапа 1: голые репозитории с локальным тегом; Makefile этапа 1 клонирует из них без сети
while read -r kind name url ref commit; do
  [ "$kind" = mirror ] || continue
  m=/f/mirror/${url#https://github.com/}
  getpin "$m" "$url" "$commit" 1 bare
  git -C "$m" tag "$ref" "$commit"
done < <(pins)
say "mirrors ok"

# --- подпроекты meson -----------------------------------------------------------------
# meson сам клонирует и накладывает заплатки из packagefiles. На время скачивания в копии .wrap:
#  - тег заменяем на коммит из pins.txt: тогда meson делает init + fetch <коммит> + checkout, как getpin;
#  - подпроектам, которые mkxp-z собирает через cmake.subproject(), пишем method = cmake, иначе
#    «meson subprojects download» после скачивания ищет meson.build и считает их неудачными.
# Потом .wrap возвращаем и пишем в .meson-subproject-wrap-hash.txt сумму исходного .wrap — ровно то,
# что записал бы meson setup, скачивая сам. zlib-darwin не качаем: он делит папку с zlib и выкачал бы zlib
# без заплаток (нужен только для macOS).
CMAKE_SUBS=" uchardet zlib physfs openal-soft fluidsynth ogg vorbis flac opus mpg123 libsndfile pixman-region "
cd /f/src/mkxp-z
mkdir -p /tmp/wraps-orig
names=""
while read -r kind name url ref commit; do
  [ "$kind" = wrap ] || continue
  w=subprojects/$name.wrap
  [ -f "$w" ] || die "no $w"
  grep -qx "url = $url" "$w" || die "$w: url differs from pins.txt"
  grep -q '^\[wrap-git\]' "$w" || die "$w is not wrap-git"
  cp "$w" /tmp/wraps-orig/
  sed -i "s/^revision = .*/revision = $commit/" "$w"
  names="$names $name"
done < <(pins)
# архивы: meson сам сверяет их source_hash
for n in libiconv libidn uchardet; do
  grep -q '^source_hash = ' "subprojects/$n.wrap" || die "$n.wrap has no source_hash"
  cp "subprojects/$n.wrap" /tmp/wraps-orig/
  names="$names $n"
done
for n in $CMAKE_SUBS; do printf "\nmethod = cmake\n" >> "subprojects/$n.wrap"; done
meson subprojects download $names
for f in /tmp/wraps-orig/*.wrap; do
  n=$(basename "$f" .wrap)
  cp "$f" "subprojects/$n.wrap"
  d=$(awk -F' *= *' '$1 == "directory" {print $2}' "$f"); d=${d:-$n}
  [ -d "subprojects/$d" ] || die "subproject $n not downloaded"
  sha256sum < "$f" | cut -d' ' -f1 > "subprojects/$d/.meson-subproject-wrap-hash.txt"
done
[ -z "$(git status --porcelain)" ] || die "mkxp-z tracked files changed by subprojects download"
while read -r kind name url ref commit; do
  [ "$kind" = wrap ] || continue
  [ "$(git -C "subprojects/$name" rev-parse HEAD)" = "$commit" ] || die "subproject $name is not at $commit"
done < <(pins)
cd /

# gcem — подмодуль FluidSynth. Без него cmake FluidSynth качает архив gcem во время сборки ядра (нужна сеть).
# Кладём тот же коммит туда, где его ищет FindGCEM.cmake (gcem/include), как сделал бы git submodule update.
FS=/f/src/mkxp-z/subprojects/fluidsynth
GCEM_PIN=$(pins | awk '$1 == "sub" && $2 == "fluidsynth/gcem" {print $5}')
link=$(git -C "$FS" ls-tree HEAD gcem | awk '$2 == "commit" {print $3}')
[ "$link" = "$GCEM_PIN" ] || die "fluidsynth gcem submodule is $link, pin $GCEM_PIN"
grep -q "GCEM_REVISION \"$GCEM_PIN\"" "$FS/cmake_admin/FindGCEM.cmake" || die "FindGCEM.cmake expects another gcem"
getpin "$FS/gcem" "$(pins | awk '$2 == "fluidsynth/gcem" {print $3}')" "$GCEM_PIN" 1
rm -rf "$FS/gcem/.git"
[ -f "$FS/gcem/include/gcem.hpp" ] || die "gcem.hpp missing"
say "subprojects ok"

# --- тексты лицензий: из чистых исходников, до любой сборки --------------------------------------
L=/f/licenses
cp /f/src/mkxp-z/COPYING "$L/mkxp-z.COPYING.txt"
cp /f/src/retroarch/COPYING "$L/RetroArch.COPYING.txt"
cp /f/src/demo/COPYING "$L/mkxp-z-libretro-emscripten.COPYING.txt"
cp /kit/licenses/* "$L/"   # рантайм, вкомпилированный в ядро (emscripten, wasi-libc), откуда — SOURCES.txt
mlic() {  # зеркало файл имя
  local m=/f/mirror/$1 c; c=$(git -C "$m" rev-parse "refs/tags/$(pins | awk -v u="https://github.com/$1" '$1 == "mirror" && $3 == u {print $4}')")
  git -C "$m" show "$c:$2" > "$L/$3"
}
mlic ruby/ruby COPYING ruby.COPYING.txt
mlic ruby/ruby BSDL ruby.BSDL.txt
mlic ruby/ruby LEGAL ruby.LEGAL.txt
mlic madler/zlib LICENSE zlib.LICENSE.txt
mlic yaml/libyaml License libyaml.License.txt
mlic WebAssembly/wabt LICENSE wabt.LICENSE.txt
for d in /f/src/mkxp-z/subprojects/*/; do
  n=$(basename "$d")
  [ "$n" = packagefiles ] && continue
  [ "$n" = packagecache ] && continue
  for f in COPYING COPYING.LIB COPYING.LGPL LICENSE LICENSE.txt LICENSE.md LICENSE_1_0.txt License.txt; do
    if [ -f "$d/$f" ] && [ ! -L "$d/$f" ]; then cp "$d/$f" "$L/$n.$f"; fi
  done
done
cp "$FS/gcem/LICENSE" "$L/fluidsynth.gcem.LICENSE"
say "licenses: $(ls "$L" | wc -l) files"

# --- ссылки: в чистых исходниках только известные (kit/symlinks/fetch.txt) ------------------------
find /f -type l -printf '%P\t%l\n' | sort > /tmp/links.txt
if ! diff -u /kit/symlinks/fetch.txt /tmp/links.txt; then die "unexpected symlinks in fetched sources (see fetch.log)"; fi

{
  echo "mkxp-z: $(git -C /f/src/mkxp-z rev-parse HEAD) = $MKXPZ_PIN + a51febb2 + 334092c3 + kit/patches/mkxp-z-no-gmgsx.patch (tree $MKXPZ_BUILD_TREE)"
  echo "git pins checked: $(pins | wc -l) (kit/pins.txt)"
  echo "pip wheels:"; sed 's/^/  /' /f/pip/wheels.sha256
  echo "apt: $(cat /f/apt/packages.txt 2>/dev/null | wc -l) packages, $(grep -m1 -o 'snapshot.ubuntu.com/ubuntu/[0-9TZ]*' /f/apt/ubuntu.sources 2>/dev/null)"
} > /f/FETCH-INFO.txt
mark_done fetch /f/.ok-fetch
log "fetch: done"
say "fetch done"
report_peak
