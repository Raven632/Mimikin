# Запуск автотестов интерфейса: Node и Chromium (только headless shell — как у tests/compat).
# Тесты и конфиг не копируются, а подключаются при запуске (compose.yml): правка теста не пересобирает образ
FROM node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f

ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
WORKDIR /runner
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund \
 && npx playwright install --with-deps --only-shell chromium \
 && rm -rf /var/lib/apt/lists/* /root/.npm
