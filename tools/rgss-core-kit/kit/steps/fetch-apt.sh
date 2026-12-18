#!/bin/bash
# Шаг fetch-apt (ubuntu:24.04 по digest, СЕТЬ ЕСТЬ). Скачивает пакеты Ubuntu для этапа 1, чтобы этап 1 шёл без сети.
# Свой код и apt, сторонний код здесь не выполняется. Пишет только в том fetch: /f/apt.
# Версии закреплены снимком архива Ubuntu на дату (snapshot.ubuntu.com): тот же набор пакетов при любом запуске.
# Подпись apt проверяет как обычно (ключ архива Ubuntu в образе), хеш каждого .deb — по подписанным спискам.
. /kit/steps/common.sh
to_log /f/logs/fetch-apt.log

SNAPSHOT=20261205T000000Z
PKGS="git curl ca-certificates build-essential automake libtool zip universal-ctags ruby patch"
A=/f/apt
export DEBIAN_FRONTEND=noninteractive

if [ "${DUMMY:-0}" = 1 ]; then
  mkdir -p $A; echo dummy > $A/packages.txt; mark_done fetch-apt /f/.ok-fetch-apt; say "dummy fetch-apt done"; exit 0
fi

log "fetch-apt: snapshot $SNAPSHOT"
rm -rf "$A" /f/.ok-fetch-apt
mkdir -p "$A/archives/partial" "$A/lists"

# 1) Сертификаты для https. snapshot.ubuntu.com отдаёт только https, а в образе ubuntu нет ca-certificates.
#    Берём пакет ca-certificates из обычного архива (http, но с проверкой подписи apt) и только распаковываем
#    его в /tmp: в систему ничего не ставим, иначе шаг 2 не скачал бы то, что этапу 1 придётся ставить.
apt-get update -qq
mkdir -p /tmp/ca && cd /tmp/ca
apt-get download -qq ca-certificates
dpkg-deb -x ca-certificates_*.deb /tmp/ca/root
cat /tmp/ca/root/usr/share/ca-certificates/mozilla/*.crt > /tmp/ca/bundle.crt
cd /

# 2) Источники — снимок на дату, те же строки получит этап 1
sed -i -e "s#^URIs: http://archive.ubuntu.com/ubuntu/#URIs: https://snapshot.ubuntu.com/ubuntu/$SNAPSHOT/#" \
       -e "s#^URIs: http://security.ubuntu.com/ubuntu/#URIs: https://snapshot.ubuntu.com/ubuntu/$SNAPSHOT/#" \
       /etc/apt/sources.list.d/ubuntu.sources
grep -q "snapshot.ubuntu.com/ubuntu/$SNAPSHOT/" /etc/apt/sources.list.d/ubuntu.sources || die "apt sources not switched to snapshot"
rm -rf /var/lib/apt/lists/*
apt-get -o Acquire::https::CAInfo=/tmp/ca/bundle.crt update -qq
apt-get -o Acquire::https::CAInfo=/tmp/ca/bundle.crt install -y -qq --download-only \
  -o Dir::Cache::Archives="$A/archives" $PKGS
# с рекомендуемыми пакетами, как в прошлом наборе; этап 1 ставит тот же набор

cp /etc/apt/sources.list.d/ubuntu.sources "$A/ubuntu.sources"
(cd /var/lib/apt/lists && find . -maxdepth 1 -type f ! -name lock -exec cp {} "$A/lists/" \;)
rm -rf "$A/archives/partial" "$A/archives/lock"
(cd "$A/archives" && ls -1 *.deb > "$A/packages.txt" && sha256sum *.deb > "$A/debs.sha256")
log "fetch-apt: $(wc -l < "$A/packages.txt") packages"
mark_done fetch-apt /f/.ok-fetch-apt
say "fetch-apt done: $(wc -l < "$A/packages.txt") packages from snapshot $SNAPSHOT"
report_peak
