#!/bin/bash
# Шаг check (ubuntu:24.04 по digest, без сети, все тома ТОЛЬКО НА ЧТЕНИЕ). Перед каждым шагом:
#   check.sh цель...   (тома fetch, stage1 и у каждой цели core-<цель>, front-<цель>)
#  - символьные ссылки сверяются со списками kit/symlinks/<том>.txt (путь и цель); лишняя ссылка — стоп;
#  - устройства, каналы, сокеты и файлы с setuid/setgid в томах — стоп;
#  - метки готовых шагов (.ok-*) — раннеру, чтобы повторный запуск продолжал с места остановки. Метка считается,
#    только если в ней отпечаток этой версии набора (kit_fp в common.sh), иначе шаг и все следующие идут заново.
# Имена файлов в томах может выбрать сторонний код, поэтому наружу они идут только очищенными.
. /kit/steps/common.sh
[ $# -gt 0 ] || die "usage: check.sh unthreaded|threaded|jspi..."
vols="fetch stage1"
for T in "$@"; do
  case "$T" in unthreaded|threaded|jspi) ;; *) die "unknown target $T" ;; esac
  vols="$vols core-$T front-$T"
done
clean() { tr -cd 'A-Za-z0-9._/+=:@ \t-' | cut -c1-160; }
rc=0
for k in $vols; do
  d=/v/$k
  [ -d "$d" ] || continue
  allow=/kit/symlinks/${k%%-*}.txt   # core-jspi -> core.txt, front-unthreaded -> front.txt
  find "$d" -type l -printf '%P\t%l\n' | sort > "/tmp/links-$k.txt"
  sort "$allow" | comm -13 - "/tmp/links-$k.txt" > "/tmp/bad-$k.txt"
  if [ -s "/tmp/bad-$k.txt" ]; then
    rc=1
    say "BAD-LINKS $k $(wc -l < "/tmp/bad-$k.txt")"
    head -20 "/tmp/bad-$k.txt" | while IFS= read -r l; do say "  link $k/$(printf '%s' "$l" | clean)"; done
  fi
  find "$d" ! -type f ! -type d ! -type l -printf '%P\n' > "/tmp/special-$k.txt"
  find "$d" -type f -perm /6000 -printf '%P\n' >> "/tmp/special-$k.txt"
  if [ -s "/tmp/special-$k.txt" ]; then
    rc=1
    say "BAD-FILES $k $(wc -l < "/tmp/special-$k.txt")"
    head -5 "/tmp/special-$k.txt" | while IFS= read -r l; do say "  file $k/$(printf '%s' "$l" | clean)"; done
  fi
done

mark() { [ -f "$2" ] && [ ! -L "$2" ] && [ "$(head -c 100 "$2")" = "$(kit_fp "$1")" ]; }   # шаг файл
marks=""
mark fetch-apt /v/fetch/.ok-fetch-apt && marks="$marks fetch-apt"
mark fetch /v/fetch/.ok-fetch && marks="$marks fetch"
mark stage1 /v/stage1/.ok-stage1 && marks="$marks stage1"
for T in "$@"; do   # kit_fp core/frontend берёт цель из T
  mark core "/v/core-$T/.ok-core-$T" && marks="$marks core-$T"
  mark frontend "/v/front-$T/.ok-frontend-$T" && marks="$marks frontend-$T"
done
say "MARKS$marks"
exit $rc
