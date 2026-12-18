#!/bin/bash
# Архив исходников ядра RGSS — то, что GPLv3 §6d требует отдавать там же, где отдаётся само ядро.
# Берёт только закреплённое: коммиты из kit/pins.txt, дерево mkxp-z после двух правок (MKXPZ_TREE, как в VERSIONS.txt) —
# у сборки 3 и новее ещё и после своей заплатки kit/patches/mkxp-z-no-gmgsx.patch (какое дерево — по BUILD-INFO.txt ядра),
# файлы — по sha256 из kit/files.sha256 и из .wrap в mkxp-z. Ничего не скачивает: источники дают аргументами.
# Детерминированный: одни и те же найденные исходники дают один и тот же архив байт в байт (дерево git с постоянной датой
# коммита, git archive, gzip -n), где бы и когда его ни собирали: в архив не идут ни пути, ни даты, ни версии этой машины.
# В исходных репозиториях ничего не запускает и ничего не пишет: их объекты подключаются к временному голому репозиторию
# как alternates (только чтение), бандлы читает git fetch во временный же репозиторий. Хуков и настроек оттуда не берём.
#
#   make-source-archive.sh -o OUT [--jspi] [--partial] [--work DIR] SOURCE...
#     -o OUT     файл .tar.gz или папка (тогда имя mkxp-z-core-source-<w12>.tar.gz, w12 — из SHA256SUMS ядра в репозитории)
#     --jspi     архив для сборки 3 (JSPI): имя и дерево mkxp-z — по её SHA256SUMS и BUILD-INFO.txt (api/src/rgss/core-jspi);
#                её заплатки и свои файлы — в build-kit/kit/patches и build-kit/kit/jspi
#     --partial  собрать и без части закреплённого: чего нет, перечислено в SOURCES.txt архива. Без флага — ошибка
#     --work DIR где создать временную папку (по умолчанию $TMPDIR или /tmp): туда идут объекты из бандлов, не исходники
#     SOURCE     git-бандл (*.bundle), репозиторий git (с рабочей копией или голый) или папка/файл с архивами исходников
set -euo pipefail
export LC_ALL=C TZ=UTC
# Свои настройки git этой машины (tar.umask, autocrlf, фильтры) не должны менять архив
export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_NAMESPACE

HERE=$(cd "$(dirname "$0")" && pwd -P)
KIT=$HERE/kit
CORE_SUMS=$HERE/../../api/src/rgss/core/SHA256SUMS
CORE_JSPI_SUMS=$HERE/../../api/src/rgss/core-jspi/SHA256SUMS
# mkxp-z, из которого собрано ядро: 5cd3203 + a51febb2 + 334092c3 (VERSIONS.txt, «DEVIATION FROM THE DEMO PIN»).
# Набор проверяет это дерево после cherry-pick; здесь берём его же, по id дерева
MKXPZ_TREE=a80220badd19cfcda0a260d76ed04653d9fa6494
# То же дерево после своей заплатки набора — без вшитого звукового шрифта GMGSx.sf2 (с сборки 3; VERSIONS.txt, DEVIATION).
# Её нет ни в одном репозитории: накладываем ту же заплатку из набора на MKXPZ_TREE и сверяем дерево
MKXPZ_NOGM_TREE=958c34a5d1b069f3ed64523b08908b73eae44da6
NOGM_PATCH=patches/mkxp-z-no-gmgsx.patch
# Дата коммита архива — постоянная, 06.12.2026 (день сборки 2): от неё время файлов в tar, и она не зависит от того, когда
# запускали скрипт. До 12.12.2026 здесь по ошибке стояло 1765065600 (07.12.2025): архив тех же исходников старым скриптом
# отличается только датами файлов
STAMP='1796515200 +0000'
# Файлы из kit/files.sha256, которых в ядре нет: инструменты сборки (WASI SDK, Binaryen — готовые программы, GPL их не
# требует), config.guess/config.sub (они уже в наборе) и гемы Ruby (в ядро не входят). Свои файлы сборки 3 (заплатка RetroArch,
# обёртка чтения и JS-библиотека) в kit/files.sha256 не лежат (их суммы — в шаге frontend) и уже в наборе: build-kit/kit/patches,
# build-kit/kit/jspi
SKIP_FILES='wasi-sdk.tar.gz binaryen.tar.gz config.guess config.sub'

die() { echo "make-source-archive: $*" >&2; exit 1; }
usage() { sed -n '11,17p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 2; }

OUT='' PARTIAL=0 WORK_PARENT=${TMPDIR:-/tmp}
SOURCES=()
while [ $# -gt 0 ]; do
  case "$1" in
    -o) [ $# -ge 2 ] || usage; OUT=$2; shift 2 ;;
    --partial) PARTIAL=1; shift ;;
    --jspi) CORE_SUMS=$CORE_JSPI_SUMS; shift ;;
    --work) [ $# -ge 2 ] || usage; WORK_PARENT=$2; shift 2 ;;
    -h|--help) usage ;;
    -*) die "unknown option $1" ;;
    *) SOURCES+=("$1"); shift ;;
  esac
done
[ -n "$OUT" ] && [ ${#SOURCES[@]} -gt 0 ] || usage
command -v git >/dev/null && command -v gzip >/dev/null && command -v sha256sum >/dev/null || die "needs git, gzip and sha256sum"
[ -f "$KIT/pins.txt" ] && [ -f "$KIT/files.sha256" ] || die "kit/pins.txt or kit/files.sha256 not found next to the script"

# Куда писать: папка — имя по хешу wasm ядра из репозитория (как адрес ядра на сервере игр)
if [ -d "$OUT" ]; then
  [ -f "$CORE_SUMS" ] || die "-o is a folder, but $CORE_SUMS is missing: give a file name"
  w12=$(awk '$2 == "mkxp-z_libretro.wasm" {print substr($1, 1, 12)}' "$CORE_SUMS")
  [[ "$w12" =~ ^[0-9a-f]{12}$ ]] || die "no mkxp-z_libretro.wasm line in $CORE_SUMS"
  OUT=${OUT%/}/mkxp-z-core-source-$w12.tar.gz
fi
case "$OUT" in *.tar.gz) ;; *) die "-o must end with .tar.gz or be a folder" ;; esac

# Из какого дерева mkxp-z собрано ядро — строка «mkxp-z: … (tree <id>)» в его BUILD-INFO.txt (её пишет шаг fetch). Архив
# должен быть ровно про это ядро, поэтому без BUILD-INFO.txt не собираем: сначала ядро — в репозиторий
CORE_INFO=$(dirname "$CORE_SUMS")/BUILD-INFO.txt
[ -f "$CORE_INFO" ] || die "$CORE_INFO is missing: put the build into the repository first (it names the mkxp-z tree)"
BUILT_TREE=$(sed -n 's/^ *mkxp-z: .*(tree \([0-9a-f]\{40\}\))$/\1/p' "$CORE_INFO" | head -1)
case "$BUILT_TREE" in
  "$MKXPZ_TREE") NOGM=0 ;;
  "$MKXPZ_NOGM_TREE") NOGM=1 ;;
  *) die "$CORE_INFO: unknown mkxp-z tree '$BUILT_TREE'" ;;
esac
BASE=$(basename "$OUT" .tar.gz)
[[ "$BASE" =~ ^[A-Za-z0-9._+-]+$ ]] || die "unsafe output name: $BASE"

WORK=$(mktemp -d "$WORK_PARENT/rgss-source.XXXXXX")
trap 'rm -rf -- "$WORK"' EXIT
W=$WORK/repo.git
git init -q --bare "$W"
rm -rf -- "$W/hooks"
# Атрибуты из деревьев исходников не трогают содержимое: без перевода строк, без $Id$, без export-ignore/subst —
# в архив идут ровно байты коммита. info/attributes главнее любых .gitattributes внутри деревьев
printf '%s\n' '* -text -eol -ident -filter -export-ignore -export-subst' > "$W/info/attributes"
export GIT_INDEX_FILE=$WORK/index
# read-tree --prefix хочет рабочую папку, хоть и не пишет в неё (без -u): даём пустую
mkdir "$WORK/wt"
G() { git --git-dir="$W" --work-tree="$WORK/wt" "$@"; }

# ---------- источники ----------
FILES=()
nb=0
for src in "${SOURCES[@]}"; do
  if [ -f "$src" ] && [[ "$src" == *.bundle ]]; then
    nb=$((nb + 1))
    G bundle verify -q "$src" >/dev/null 2>&1 || die "not a valid complete git bundle: $src"
    G fetch -q --no-tags "$src" "+refs/*:refs/src/b$nb/*" || die "cannot read bundle $src"
  elif [ -d "$src" ]; then
    obj=''
    if [ -d "$src/.git/objects" ]; then obj=$src/.git/objects
    elif [ -f "$src/.git" ]; then
      gd=$(sed -n 's/^gitdir: //p' "$src/.git" | head -1)
      case "$gd" in /*) ;; ?*) gd=$src/$gd ;; esac
      [ -n "$gd" ] && [ -d "$gd/objects" ] && obj=$gd/objects
    elif [ -d "$src/objects" ] && [ -f "$src/HEAD" ]; then obj=$src/objects
    fi
    if [ -n "$obj" ]; then (cd "$obj" && pwd -P) >> "$W/objects/info/alternates"
    else while IFS= read -r -d '' f; do FILES+=("$f"); done < <(find "$src" -maxdepth 1 -type f -print0 | sort -z)
    fi
  elif [ -f "$src" ]; then FILES+=("$src")
  else die "no such source: $src"
  fi
done

have() { G cat-file -e "$1^{$2}" 2>/dev/null; }
MANIFEST=$WORK/SOURCES.txt
MISSING=0
: > "$WORK/body.txt"
note() { printf '%s\n' "$*" >> "$WORK/body.txt"; }
miss() { note "MISSING  $*"; MISSING=$((MISSING + 1)); }

# ---------- git: закреплённые коммиты ----------
add_tree() {  # путь дерево
  G update-index -q --force-remove "$1" 2>/dev/null || true   # подмодуль-ссылка на этом месте (fluidsynth/gcem)
  G read-tree --prefix="$1/" "$2"
}
note "== Git sources (kind  name  url  ref  commit  tree  ->  path in this archive) =="
while read -r kind name url ref commit; do
  case "$kind" in
    main) path=src/$name ;;
    fix) path='' ;;
    mirror) path=src/stage1/$name ;;
    wrap) path=src/subprojects/$name ;;
    sub) path=src/subprojects/$name ;;
    *) die "unknown kind in pins.txt: $kind" ;;
  esac
  [[ "$name" =~ ^[A-Za-z0-9._/+-]+$ ]] && [[ "$commit" =~ ^[0-9a-f]{40}$ ]] || die "bad line in pins.txt: $kind $name"
  if [ "$kind" = main ] && [ "$name" = mkxp-z ]; then
    # Собрано не из пина, а из пина с двумя правками: кладём ровно то дерево, правки — отдельными файлами ниже
    if ! have "$MKXPZ_TREE" tree; then miss "main  mkxp-z  $url  tree $MKXPZ_TREE (= $commit + fixes)"; continue; fi
    add_tree "$path" "$MKXPZ_TREE"
    if [ "$NOGM" = 1 ]; then
      # Ядро без вшитого GMGSx: та же заплатка, что накладывает шаг fetch, — только в индекс временного репозитория
      G apply --cached --directory="$path" "$KIT/$NOGM_PATCH" || die "kit/$NOGM_PATCH does not apply to $MKXPZ_TREE"
      [ "$(G write-tree --prefix="$path/")" = "$MKXPZ_NOGM_TREE" ] || die "mkxp-z tree after kit/$NOGM_PATCH differs"
      blob=$(G hash-object -w --no-filters -- "$KIT/$NOGM_PATCH")
      G update-index --add --cacheinfo "100644,$blob,patches/mkxp-z-no-gmgsx.patch"
      note "main  mkxp-z  $url  $ref  $commit + fixes + kit patch  $MKXPZ_NOGM_TREE  ->  $path (kit patch: patches/mkxp-z-no-gmgsx.patch)"
    else note "main  mkxp-z  $url  $ref  $commit + fixes  $MKXPZ_TREE  ->  $path"
    fi
    continue
  fi
  if [ "$kind" = fix ]; then
    if have "$commit" commit; then
      blob=$(G format-patch -1 --stdout --no-signature --full-index "$commit" | G hash-object -w --stdin)
      G update-index --add --cacheinfo "100644,$blob,patches/mkxp-z-$ref.patch"
      note "fix   mkxp-z  $url  $ref  $commit  (already in src/mkxp-z)  ->  patches/mkxp-z-$ref.patch"
    else miss "fix   mkxp-z  $url  $ref  $commit"; fi
    continue
  fi
  if have "$commit" commit; then
    tree=$(G rev-parse "$commit^{tree}")
    add_tree "$path" "$tree"
    note "$kind  $name  $url  $ref  $commit  $tree  ->  $path"
  else miss "$kind  $name  $url  $ref  $commit"
  fi
done < <(grep -v '^#' "$KIT/pins.txt" | awk 'NF == 5')

# ---------- файлы по sha256 ----------
# Что ждём: kit/files.sha256 (без инструментов) и архивы из .wrap mkxp-z (source_filename + source_hash)
declare -A WANT
while read -r sum name; do
  case " $SKIP_FILES " in *" $name "*) continue ;; esac
  case "$name" in *.gem) continue ;; esac
  WANT[$sum]=$name
done < "$KIT/files.sha256"
if have "$MKXPZ_TREE" tree; then
  while read -r wrap; do
    text=$(G cat-file -p "$MKXPZ_TREE:subprojects/$wrap")
    fn=$(printf '%s\n' "$text" | sed -n 's/^source_filename *= *//p' | head -1)
    hs=$(printf '%s\n' "$text" | sed -n 's/^source_hash *= *//p' | head -1)
    if [[ "$hs" =~ ^[0-9a-f]{64}$ ]] && [[ "$fn" =~ ^[A-Za-z0-9._+-]+$ ]]; then WANT[$hs]=$fn; fi
  done < <(G ls-tree --name-only "$MKXPZ_TREE" subprojects/ | sed -n 's|^subprojects/\(.*\.wrap\)$|\1|p')
fi
declare -A GOT
for f in "${FILES[@]+"${FILES[@]}"}"; do
  [ -f "$f" ] && [ ! -L "$f" ] || continue
  [ "$(stat -c %s -- "$f")" -le $((1024 * 1024 * 1024)) ] || continue
  sum=$(sha256sum -- "$f" | cut -d' ' -f1)
  name=${WANT[$sum]:-}
  [ -n "$name" ] && [ -z "${GOT[$sum]:-}" ] || continue
  blob=$(G hash-object -w -- "$f")
  G update-index --add --cacheinfo "100644,$blob,files/$name"
  GOT[$sum]=$name
done
note ''
note '== Files (sha256  name  ->  path in this archive) =='
for sum in $(printf '%s\n' "${!WANT[@]}" | sort); do
  name=${WANT[$sum]}
  if [ -n "${GOT[$sum]:-}" ]; then note "$sum  $name  ->  files/$name"; else miss "$sum  $name"; fi
done

# ---------- набор сборки (эта папка) ----------
# Только сам набор: файлы из SHA256SUMS.txt (и они должны с ним сходиться — изменённый набор в архив не кладём), сам список,
# README и этот скрипт. Результат сборки и логи (out/), если собирали прямо здесь, — не исходники
kit_files() {
  awk '{ sub(/^[0-9a-f]{64}  /, ""); print }' "$HERE/SHA256SUMS.txt"
  printf '%s\n' SHA256SUMS.txt README.md make-source-archive.sh .gitattributes
}
(cd "$HERE" && sha256sum --quiet -c SHA256SUMS.txt) >&2 || die "the kit does not match its SHA256SUMS.txt"
while IFS= read -r rel; do
  f=$HERE/$rel
  [ -f "$f" ] && [ ! -L "$f" ] || continue
  mode=100644; [ -x "$f" ] && mode=100755
  blob=$(G hash-object -w --no-filters -- "$f")
  G update-index --add --cacheinfo "$mode,$blob,build-kit/$rel"
done < <(kit_files | LC_ALL=C sort -u)

# ---------- опись ----------
{
  echo "Complete corresponding source of the mkxp-z browser core used by Mimikin for RPG Maker XP / VX / VX Ace."
  echo "Made by build-kit/make-source-archive.sh from pinned sources only (build-kit/kit/pins.txt, build-kit/kit/files.sha256)."
  echo
  echo "src/mkxp-z          the core (mkxp-z) exactly as built: pin + the fixes in patches/ (since build 3 also"
  echo "                    patches/mkxp-z-no-gmgsx.patch: no built-in GMGSx.sf2 sound font)"
  echo "src/demo            the build recipe it comes from (mkxp-z-libretro-emscripten)"
  echo "src/retroarch       the RetroArch web frontend"
  echo "src/stage1/<name>   Ruby and what stage 1 builds with it (Ruby is patched by src/mkxp-z/libretro/*.patch)"
  echo "src/subprojects/<name>  the meson subprojects of src/mkxp-z, pristine; the build applies"
  echo "                    src/mkxp-z/subprojects/packagefiles/ to them"
  echo "files/              source archives fetched as files (checked by sha256)"
  echo "build-kit/          the kit that built the core, flags and tools: build-kit/VERSIONS.txt, build-kit/README.md"
  echo "                    (build 3, JSPI: its RetroArch patch and the two files it adds are build-kit/kit/patches/ and"
  echo "                    build-kit/kit/jspi/)"
  echo "Not included: the compilers (emscripten/emsdk image, WASI SDK, Binaryen), which the kit fetches by digest/sha256."
  echo "The zlib port that RetroArch builds (-s USE_ZLIB=1) is zlib v1.3.1, the same commit as src/stage1/zlib."
  echo
  if [ "$MISSING" -gt 0 ]; then
    echo "INCOMPLETE: $MISSING pinned source(s) were not available when this archive was made (lines MISSING below)."
    echo "Each one is public at the address and commit given; build-kit/kit/steps/fetch.sh fetches them."
    echo
  fi
  cat "$WORK/body.txt"
} > "$MANIFEST"
blob=$(G hash-object -w --no-filters -- "$MANIFEST")
G update-index --add --cacheinfo "100644,$blob,SOURCES.txt"

if [ "$MISSING" -gt 0 ] && [ "$PARTIAL" != 1 ]; then
  grep '^MISSING' "$WORK/body.txt" >&2
  die "$MISSING pinned source(s) missing; give more SOURCE arguments or use --partial"
fi

tree=$(G write-tree)
commit=$(GIT_AUTHOR_NAME='rgss-core-kit' GIT_AUTHOR_EMAIL='kit@localhost' GIT_AUTHOR_DATE="$STAMP" \
  GIT_COMMITTER_NAME='rgss-core-kit' GIT_COMMITTER_EMAIL='kit@localhost' GIT_COMMITTER_DATE="$STAMP" \
  G commit-tree "$tree" -m "$BASE")
mkdir -p "$(dirname "$OUT")"
G -c tar.umask=0022 archive --format=tar --prefix="$BASE/" "$commit" | gzip -9 -n > "$OUT.part"
mv -f -- "$OUT.part" "$OUT"
echo "tree    $tree"
echo "missing $MISSING"
echo "bytes   $(stat -c %s -- "$OUT")"
echo "sha256  $(sha256sum -- "$OUT" | cut -d' ' -f1)  $OUT"
