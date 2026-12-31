#!/usr/bin/env bash
# Автотесты интерфейса Mimikin. Собирает образ библиотеки из рабочей копии, кладёт в него демо-библиотеку
# (api/scripts/demo-library.js) и гоняет Playwright против этого сервера. Аргументы уходят Playwright'у:
#   tests/e2e/run.sh                 — все тесты
#   tests/e2e/run.sh -g корзина      — только с «корзина» в названии
#   E2E_NO_BUILD=1 tests/e2e/run.sh  — без пересборки образов (быстрее, если код сервера не менялся)
#   VISUAL=readme tests/e2e/run.sh   — картинки README и сайта (specs/readme.visual.js)
# Отчёт с трассами упавших тестов — tests/e2e/report/html, журнал сервера — tests/e2e/report/app.log
set -euo pipefail
cd "$(dirname "$0")"
# Проект compose задаёт compose.yml; чужое имя из окружения увело бы down -v в другой проект
unset COMPOSE_PROJECT_NAME
mkdir -p report

# Журнал сервера и остановка контейнеров — при любом выходе, и при сбое запуска (сборка, демо-библиотека,
# ожидание сервера): иначе от упавшего запуска не остаётся ни строчки лога
finish() {
  docker compose logs --no-color mimikin > report/app.log 2>&1 || true
  docker compose down -v --remove-orphans >/dev/null 2>&1 || true
}
trap finish EXIT

docker compose down -v --remove-orphans >/dev/null 2>&1 || true
# Картинкам README нужна библиотека демо-сайта: демо-игры и дополнение ../demo/rich.js. Звуки её сцен синтезирует полный ffmpeg
readme=; [ "${VISUAL:-}" != readme ] || readme=1
[ -n "${E2E_NO_BUILD:-}" ] || docker compose build ${readme:+--build-arg DEV_PACKAGES=ffmpeg}
# Снимкам экрана — один и тот же «сегодня» (fixtures.js, DEMO_NOW): даты игр демо считаются от него
if [ -n "$readme" ]; then
  docker compose run --rm --no-deps -e DEMO_NOW=2026-10-03T12:00:00Z -e TZ=UTC -v "$PWD/../demo:/demo:ro" mimikin \
    sh -c 'node scripts/demo-library.js /games --user demo --password demo-pass-123 && node /demo/rich.js /games'
else
  docker compose run --rm --no-deps ${VISUAL:+-e DEMO_NOW=2026-10-03T12:00:00Z} mimikin node scripts/demo-library.js /games
fi
docker compose up -d --wait mimikin

set +e
docker compose run --rm runner npx playwright test -c e2e/playwright.config.js "$@"
status=$?
set -e

exit $status
