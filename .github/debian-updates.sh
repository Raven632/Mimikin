#!/bin/sh
# Раз в неделю (audit.yml): вышла ли в Debian новая версия того, из чего собран образ. Нет — тихо; есть — красное задание и
# готовые строки для docker/debian-versions.txt. Файл копируется в Dockerfile перед apt, поэтому правка строки и есть обновление:
# слои собираются заново и берут свежие пакеты. Версии здесь — отметка, а не закрепление: старая копия кода собирается и без неё
# Новый libwebp7 — пересобрать и образ помощника (Dockerfile.helper): с другой версией он кадры сцен не склеивает (pictureWork.js)
set -eu
# Error-Mode=any: без него apt при молчащем зеркале только предупреждает, и сравнение шло бы с пустым или вчерашним списком — ложная
# «новая версия» или, хуже, ложное «новых нет»
apt-get update -q -o Acquire::Retries=3 -o Acquire::http::Timeout=20 -o APT::Update::Error-Mode=any >/dev/null || {
  echo "Списки Debian не скачались: версии не проверены. Это сбой сети или зеркала, а не новая версия — запустите задание ещё раз"; exit 1; }
fresh=''
while read -r pkg have; do
  now=$(apt-cache policy "$pkg" | awk '/Candidate:/{print $2}')
  [ -n "$now" ] || { echo "Пакета $pkg в Debian больше нет: проверьте Dockerfile"; fresh=1; continue; }
  dpkg --compare-versions "$now" le "$have" || { echo "В образе $pkg $have, в Debian новее:"; echo "$pkg $now"; fresh=1; }
done < "$1"
[ -z "$fresh" ] || exit 1
echo "Новых версий ffmpeg и его библиотек в Debian нет"
