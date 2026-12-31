# Образ собирается в несколько этапов. Всё, что нужно только для сборки (компилятор, Python, wget, npm-кэш),
# остаётся в промежуточных этапах, а в итоговый образ попадают готовые файлы: сайт, node_modules, ffmpeg и 7zz.
# Базовые образы закреплены по digest (индекс всех платформ): тот же тег завтра может указывать на другой образ.
# Новые digest раз в месяц предлагает Dependabot (.github/dependabot.yml)

# Основа сервера — slim-версия node: ~200 МБ вместо 1,1 ГБ полной. Тот же digest — у этапа ffmpeg ниже; интерфейс в
# docker-compose.dev.yml берёт этот этап
FROM node:22-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070 AS base

# ==========================================
# ЭТАП 1: интерфейс (React + Vite)
# ==========================================
FROM node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400 AS frontend

WORKDIR /app/frontend

COPY frontend/package*.json ./
# npm ci ставит пакеты строго по lock-файлу
RUN npm ci

COPY frontend/ ./
RUN npm run build
# Скрипты для страницы игры — сжатыми в ту же папку: итоговый образ кладёт её поверх исходников (build-ingame.mjs)
COPY api/public/*.js /app/ingame/
RUN node build-ingame.mjs /app/ingame dist
# На выходе — готовая папка /app/frontend/dist

# ==========================================
# ЭТАП 2: пакеты сервера и 7-Zip
# ==========================================
FROM base AS deps

WORKDIR /app/api

# python3, make и g++ — чтобы собрать sqlite3 (ниже); в итоговый образ они не попадают
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates wget xz-utils python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

# 7-Zip — официальная сборка 7zz: p7zip из Debian старый и не знает новых версий RAR.
# Образ собирается для x86 и ARM (Raspberry Pi, Mac на M-чипах): у 7-Zip под каждую своя сборка.
# sha256 — архивов релиза 26.00 (github.com/ip7z/7zip/releases/tag/26.00): скачалось не то — сборка останавливается.
# Новая версия 7-Zip — новые адрес и обе суммы (sha256sum скачанных архивов, сверить с полем digest релиза на GitHub)
ARG TARGETARCH
RUN case "${TARGETARCH:-amd64}" in \
      arm64) arch=arm64 sum=aa8f3d0a19af9674d3af0ec788b4e261501071e626cd75ad149f1c2c176cc87d ;; \
      *) arch=x64 sum=c74dc4a48492cde43f5fec10d53fb2a66f520e4a62a69d630c44cb22c477edc6 ;; esac \
    && wget -q "https://github.com/ip7z/7zip/releases/download/26.00/7z2600-linux-${arch}.tar.xz" -O 7z.tar.xz \
    && echo "${sum}  7z.tar.xz" | sha256sum -c - \
    && tar xf 7z.tar.xz 7zz \
    && mv 7zz /usr/local/bin/7zz \
    && rm -f 7z.tar.xz \
    && 7zz i > /dev/null

COPY api/package*.json ./
# Готовая сборка sqlite3 рассчитана на glibc 2.38+, а в Debian 12 (основа node:22-slim) — 2.36:
# с ней сервер падает на старте. Поэтому sqlite3 собираем из исходников под этот образ
# onnxruntime-node (распознавание картинок в галерее) везёт сборки под все системы, а на linux/x64 ещё докачивает
# CUDA — 500 МБ. Серверу нужен только процессор и своя система: CUDA не качаем, чужие сборки удаляем (~25 МБ остаётся)
RUN ONNXRUNTIME_NODE_INSTALL_CUDA=skip npm ci --omit=dev \
    && npm rebuild sqlite3 --build-from-source \
    && case "${TARGETARCH:-amd64}" in arm64) arch=arm64 ;; *) arch=x64 ;; esac \
    && ort=node_modules/onnxruntime-node/bin/napi-v3 \
    && find "$ort" -mindepth 1 -maxdepth 1 ! -name linux -exec rm -rf {} + \
    && find "$ort/linux" -mindepth 1 -maxdepth 1 ! -name "$arch" -exec rm -rf {} + \
    && rm -f "$ort/linux/$arch"/libonnxruntime_providers_cuda.so "$ort/linux/$arch"/libonnxruntime_providers_tensorrt.so \
    && node -e "require('sqlite3'); require('bcrypt'); require('onnxruntime-node')"

# Серверу нужны только сами модули. Лишнее: исходники и объектные файлы sqlite3, вторая копия libonnxruntime (.so.1 и .so.1.21.0 —
# один и тот же файл, модуль грузит .so.1), сборки bcrypt под чужие системы, пакеты установщиков (node-gyp, tar и другие) и описания
# типов. Последняя строка — проверка, что нужное на месте: пакет стал читать удалённое — не соберётся образ, а не упадёт сервер
RUN case "${TARGETARCH:-amd64}" in arm64) arch=arm64 ;; *) arch=x64 ;; esac \
    && cd node_modules \
    && rm -f onnxruntime-node/bin/napi-v3/linux/$arch/libonnxruntime.so.1.* \
    && find bcrypt/prebuilds -mindepth 1 -maxdepth 1 ! -name "linux-$arch" -exec rm -rf {} + \
    && find . -type d -name obj.target -prune -exec rm -rf {} + \
    && find . -type f -path '*/build/*' \( -name '*.[aod]' -o -name '*.mk' -o -name '*Makefile' -o -name '*.gypi' -o -name '*.ar-file-list' \) -delete \
    && rm -rf sqlite3/deps sqlite3/src sqlite3/build/Release/obj \
       node-gyp prebuild-install tar undici undici-types @types nan node-addon-api global-agent \
    && find . -type f \( -name '*.d.ts' -o -name '*.d.mts' -o -name '*.d.cts' -o -name '*.map' \) -delete \
    && find . -type d -empty -delete \
    && cd .. && node -e "for (const m of Object.keys(require('./package.json').dependencies)) require(m); \
       const b = require('bcrypt'); if (!b.compareSync('a', b.hashSync('a', 4))) process.exit(1); \
       new (require('sqlite3').Database)(':memory:').exec('create virtual table t using fts5(x)', (e) => process.exit(e ? 1 : 0))"

# ==========================================
# ЭТАП 3: ffmpeg
# ==========================================
# Пакет ffmpeg из Debian тянет 190 пакетов и 477 МБ (LLVM, видеодрайверы, синтез речи, x265), а при каждом запуске грузит 214
# библиотек. Собираем тот же ffmpeg — исходный пакет Debian со всеми его заплатками — только с тем, что зовёт код. Подпись исходника
# проверяет apt. Версия та же, что в пакете: помощник сверяет swscale и libwebp со своими (services/pictureWork.js, composeGate)
#
# Собирает всегда компилятор своей машины, и когда на x86 готовят образ для ARM: под эмуляцией это шло бы десятки минут.
# --fatal-warnings: опечатка или пропавшая библиотека в списке — ошибка сборки, а не ffmpeg, которому молча чего-то не хватает.
# Инструменты в том же RUN и удаляются: иначе у каждого, кто собирает сам, в кэше сборки остались бы ещё полгигабайта
FROM --platform=$BUILDPLATFORM node:22-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070 AS ffmpeg
ARG BUILDARCH
ARG TARGETARCH
# Меняется — слой собирается заново и берёт свежие исходники и библиотеки (.github/debian-updates.sh скажет, когда пора)
# Папка — docker/, а не deploy/: той в архиве исходников с GitHub нет (.gitattributes), и образ из него не собрался бы
COPY docker/debian-versions.txt docker/ffmpeg-flags.txt /build/
WORKDIR /build
RUN sed -i 's/^Types: deb$/Types: deb deb-src/' /etc/apt/sources.list.d/debian.sources \
    && to="${TARGETARCH:-amd64}" cross= tools= && had="$(apt-mark showmanual)" \
    && if [ "$to" != "${BUILDARCH:-$to}" ]; then \
         case "$to" in arm64) cpu=aarch64 ;; amd64) cpu=x86_64 ;; esac; tri="$cpu-linux-gnu"; dpkg --add-architecture "$to"; \
         tools="gcc-$(echo "$cpu" | tr _ -)-linux-gnu libc6-dev-$to-cross"; export PKG_CONFIG_LIBDIR="/usr/lib/$tri/pkgconfig:/usr/share/pkgconfig"; \
         cross="--enable-cross-compile --arch=$cpu --target-os=linux --cross-prefix=$tri- --pkg-config=pkg-config"; \
       fi \
    && apt-get update && apt-get install -y --no-install-recommends make gcc libc6-dev nasm pkg-config dpkg-dev xz-utils $tools \
       "zlib1g-dev:$to" "libwebp-dev:$to" "libvpx-dev:$to" "libdav1d-dev:$to" \
    && apt-get source ffmpeg && cd ffmpeg-*/ \
    && ./configure --extra-version="$(dpkg-parsechangelog -S Version | sed 's/.*-//')" --fatal-warnings $cross $(cat ../ffmpeg-flags.txt) \
    && make -j"$(nproc)" && make install-progs install-libs \
    && mkdir /opt/ffmpeg/doc && cp LICENSE.md COPYING.LGPLv2.1 debian/copyright /opt/ffmpeg/doc/ \
    && rm -rf /opt/ffmpeg/include /opt/ffmpeg/lib/pkgconfig /build/ffmpeg* \
    && apt-mark auto '.*' >/dev/null && apt-mark manual $had >/dev/null && apt-get purge -y --auto-remove >/dev/null \
    && rm -rf /var/lib/apt/lists/*

# ==========================================
# ЭТАП 4: код сервера двумя частями
# ==========================================
# Ядра, шрифты и звуки RPG Maker XP/VX — 38 МБ, и они почти не меняются, а код сервера меняется каждый день. Отдельным слоем
# обновление их не пишет и не качает заново. Одна дата и одни права у всех файлов — чтобы слой и на другой машине вышел байт в байт
# тем же: иначе каждый выпуск качался бы целиком
FROM base AS rgss
COPY api/src/rgss/core/ /out/app/api/src/rgss/core/
COPY api/src/rgss/core-jspi/ /out/app/api/src/rgss/core-jspi/
COPY api/src/rgss/fonts/ /out/app/api/src/rgss/fonts/
COPY api/src/rgss/soundfonts/ /out/app/api/src/rgss/soundfonts/
RUN chmod -R u=rwX,go=rX /out && find /out -exec touch -h -d 2000-01-01 {} +

# Папкой, а не RUN --mount: на системах с SELinux Podman не даёт такую папку прочесть, и в образ молча ушёл бы пустой код
FROM base AS api
COPY api/ /out/
RUN cd /out/src/rgss && rm -r core core-jspi fonts soundfonts

# ==========================================
# ЭТАП 5: сервер
# ==========================================
FROM base

# До WORKDIR: папки /app/api/src приходят из слоя ядер со своей датой, а не создаются с сегодняшней
COPY --from=rgss /out/ /

WORKDIR /app/api

# Библиотеки своего ffmpeg (этап 3) — пакетами Debian; fonts-dejavu-core — моноширинный шрифт играм XP/VX (rgss/mkxpConfig.js),
# раньше его заодно приносил пакет ffmpeg
COPY docker/debian-versions.txt /etc/mimikin-debian-versions.txt
# DEV_PACKAGES=ffmpeg — только для разработки (docker-compose.dev.yml): тесты сами готовят ролики и звуки (testsrc, x264, vorbis),
# свой ffmpeg этого не умеет. Здесь, а не этапом поверх готового образа: иначе полгигабайта ставились бы заново с каждой правкой кода
ARG DEV_PACKAGES=
RUN apt-get update && apt-get install -y --no-install-recommends \
       ca-certificates libwebp7 libwebpmux3 libvpx7 libdav1d6 fonts-dejavu-core $DEV_PACKAGES \
    && rm -rf /var/lib/apt/lists/*

# ffmpeg — обложки, кадры, миниатюры, звук для iOS. Стоит полный из пакета — свой его не заслоняет
COPY --from=ffmpeg /opt/ffmpeg/ /opt/ffmpeg/
RUN { [ -x /usr/bin/ffmpeg ] || ln -s /opt/ffmpeg/bin/ffmpeg /opt/ffmpeg/bin/ffprobe /usr/local/bin/; } && ffmpeg -version && ffprobe -version

COPY --from=deps /usr/local/bin/7zz /usr/local/bin/7zz
COPY --chown=node:node --from=deps /app/api/node_modules ./node_modules

# Исходники сервера и собранный сайт
COPY --chown=node:node --from=api /out/ ./
COPY --chown=node:node --from=frontend /app/frontend/dist/ ./public/

# Без Redis рядом (docker run одним контейнером) — кэш в памяти. docker-compose.yml задаёт свой Redis
ENV REDIS_URL=memory

# Точка входа: готовит смонтированную папку и сбрасывает права до пользователя node
COPY docker-entrypoint.sh /usr/local/bin/
RUN chmod +x /usr/local/bin/docker-entrypoint.sh

# Разбор картинок для поиска и ленты — по умолчанию включён, как в docker-compose.yml: это основная часть библиотеки, а без
# него и поиск, и лента пусты. Выключается в «Настройках», и это главнее (services/galleryModels.js). Модели закрываются
# после простоя; порог mmap — чтобы их память уходила системе: с обычным glibc держит крупные куски у себя, и после
# закрытия процесс занимает 600-850 МБ вместо 150-280 (замерено на всех трёх моделях)
ENV PICTURE_PASS=1 MALLOC_MMAP_THRESHOLD_=131072

# 3000 — библиотека, 3001 — игры на своём адресе (api/src/routes/play.js)
EXPOSE 3000 3001
VOLUME ["/games"]
ENV GAMES_DIR=/games NODE_ENV=production
# Готовый образ, выложенный в реестр, знает своё имя (docker build --build-arg MIMIKIN_IMAGE=<имя без тега>): «О программе»
# подскажет, как обновиться
ARG MIMIKIN_IMAGE=
ENV MIMIKIN_IMAGE=$MIMIKIN_IMAGE

LABEL org.opencontainers.image.title="Mimikin" \
      org.opencontainers.image.description="Self-hosted library for RPG Maker MV/MZ games: play in the browser, saves on the server" \
      org.opencontainers.image.licenses="AGPL-3.0-only"

ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "server.js"]
