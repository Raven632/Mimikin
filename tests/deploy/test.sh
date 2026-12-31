#!/usr/bin/env bash
# Проверка скрипта выкладки: настоящий git, поддельные docker и curl.
# Всё — во временной папке, настоящую установку и службы скрипты не видят. Запуск: tests/deploy/test.sh
set -Eeuo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
export TMPDIR="$T"
mkdir -p "$T/bin"
failures=0
check() { if eval "$2"; then echo "  ok: $1"; else echo "  ПРОВАЛ: $1"; failures=$((failures + 1)); fi; }

# Поддельные команды пишут вызовы в журнал; DOCKER_MODE: fail — сборка не вышла, kill — сборку убили вместе со скриптом,
# kill-up — убили при запуске новой версии (после снимка базы), fail-kill — сборка не вышла и убили откат;
# GATE_MODE=wait — приложение отвечает «в библиотеке играют, подождите»; NEWDB — слово, которое «новая версия» пишет в базу
# при первом запуске (так видно, чья база осталась на месте после отката); SECURITY — что docker info говорит о защите (SELinux)
cat > "$T/bin/docker" <<'FAKE'
#!/usr/bin/env bash
echo "docker $*" >> "$LOG"
case "$*" in
  "compose config --images") echo proj-rpg-library ;;
  *SecurityOptions*) echo "${SECURITY:-}" ;;
  "compose exec"*) [ "${GATE_MODE:-}" != wait ] || echo wait ;;
  "compose build"*)
    [ "${DOCKER_MODE:-}" != kill ] || kill -9 "$PPID"
    [ "${DOCKER_MODE:-}" != fail ] && [ "${DOCKER_MODE:-}" != fail-kill ] || exit 1 ;;
  "compose up -d --build"*) ;;
  "compose up -d --no-build"*)
    if [ -n "${NEWDB:-}" ] && [ ! -e "$T_MARK/wrote" ]; then touch "$T_MARK/wrote"; echo "$NEWDB" > "$DATA_DIR/library.db"; fi
    [ "${DOCKER_MODE:-}" != fail-kill ] || kill -9 "$PPID"
    if [ "${DOCKER_MODE:-}" = kill-up ] && [ ! -e "$T_MARK/upkilled" ]; then touch "$T_MARK/upkilled"; kill -9 "$PPID"; fi ;;
esac
exit 0
FAKE
# sqlite3 из хоста тест не нужен: «база» в тесте — слово в файле
cat > "$T/bin/sqlite3" <<'FAKE'
#!/usr/bin/env bash
echo "${SQLITE_MODE:-ok}"
FAKE
cat > "$T/bin/curl" <<'FAKE'
#!/usr/bin/env bash
echo "curl $*" >> "$LOG"
case "$*" in *sendMessage*) exit 0 ;; esac
[ "${CURL_MODE:-}" != fail ]
FAKE
chmod +x "$T/bin/"*
export PATH="$T/bin:$PATH" LOG="$T/log" HEALTH_TRIES=1 HEALTH_SLEEP=0 T_MARK="$T" DATA_DIR="$T/games"
mkdir -p "$DATA_DIR"; echo old > "$DATA_DIR/library.db"
: > "$LOG"
calls() { grep -c -- "$1" "$LOG" || true; }

# --- Выкладка: настоящий репозиторий и ветка deploy
export STATE_DIR="$T/state" DEPLOY_MIN_FREE_GB=0
git init -q --bare "$T/origin.git"
git clone -q "$T/origin.git" "$T/app" 2>/dev/null
cd "$T/app"
git config user.email t@t; git config user.name t; git config commit.gpgsign false
mkdir deploy
cp "$ROOT/deploy/pull-deploy.sh" "$ROOT/deploy/notify.sh" deploy/
printf 'TELEGRAM_BOT_TOKEN=x\nTELEGRAM_CHAT_ID=1\n' > .env; echo .env > .gitignore
git add -A; git commit -qm one; git branch -M deploy; git push -q origin deploy
start=$(git rev-parse HEAD)
next() {   # новый коммит на GitHub; рабочая копия остаётся на прежнем
    git clone -q -b deploy "$T/origin.git" "$T/up" 2>/dev/null
    (cd "$T/up"; git config user.email t@t; git config user.name t; git config commit.gpgsign false; git commit -q --allow-empty -m "$1"; git push -q origin deploy; git rev-parse HEAD)
    rm -rf "$T/up"
}
deploy() { "$T/app/deploy/pull-deploy.sh" >> "$T/out" 2>&1 || true; }

echo "выкладка: обычная"
sha=$(next two)
deploy
check 'код обновлён' '[ "$(git rev-parse HEAD)" = "$sha" ]'
check 'образ сохранён в запас' '[ "$(calls "image tag proj-rpg-library:latest proj-rpg-library:previous")" = 1 ]'
check 'кэш оставлен с запасом' '[ "$(calls "max-used-space 20GB")" = 1 ]'
check 'следов сборки нет' '[ ! -e "$STATE_DIR/building" ]'
: > "$LOG"; deploy
check 'нового нет — ничего не делает' '[ ! -s "$LOG" ]'

echo "выкладка: мало места"
sha=$(next three); before=$(git rev-parse HEAD)
DEPLOY_MIN_FREE_GB=999999999 deploy
DEPLOY_MIN_FREE_GB=999999999 deploy
check 'код не тронут' '[ "$(git rev-parse HEAD)" = "$before" ]'
check 'сборки не было' '[ "$(calls "compose up")" = 0 ]'
check 'сообщение одно' '[ "$(calls "sendMessage")" = 1 ]'
: > "$LOG"; deploy
check 'место появилось — обновился' '[ "$(git rev-parse HEAD)" = "$sha" ] && [ ! -e "$STATE_DIR/low-disk" ]'

echo "выкладка: сборку убили"
before=$(git rev-parse HEAD); sha=$(next four); : > "$LOG"
DOCKER_MODE=kill deploy
check 'код новый, сборка помечена' '[ "$(git rev-parse HEAD)" = "$sha" ] && [ -e "$STATE_DIR/building" ]'
tags=$(calls "image tag")
deploy
check 'следующий запуск собрал заново' '[ "$(calls "compose build")" = 2 ] && [ ! -e "$STATE_DIR/building" ]'
check 'запас не перезаписан' '[ "$(calls "image tag proj-rpg-library:latest proj-rpg-library:previous")" = "$tags" ]'

echo "выкладка: убивают каждый раз"
before=$(git rev-parse HEAD); sha=$(next five); : > "$LOG"
for _ in 1 2 3; do DOCKER_MODE=kill deploy; done
check 'три попытки' '[ "$(calls "compose build")" = 3 ] && [ "$(git rev-parse HEAD)" = "$sha" ]'
deploy
check 'откат на работавшую версию' '[ "$(git rev-parse HEAD)" = "$before" ] && [ "$(cat "$STATE_DIR/failed")" = "$sha" ]'
check 'запас возвращён, сказано в Telegram' '[ "$(calls "image tag proj-rpg-library:previous proj-rpg-library:latest")" = 1 ] && [ "$(calls "sendMessage")" = 1 ]'
: > "$LOG"; deploy
check 'этот коммит больше не трогает' '[ "$(calls "compose up")" = 0 ] && [ "$(git rev-parse HEAD)" = "$before" ]'

echo "выкладка: не собралось"
sha=$(next six); before=$(git rev-parse HEAD); : > "$LOG"
DOCKER_MODE=fail deploy
check 'откат сразу, без повторов' '[ "$(git rev-parse HEAD)" = "$before" ] && [ ! -e "$STATE_DIR/building" ] && [ "$(cat "$STATE_DIR/failed")" = "$sha" ]'

echo "выкладка: не ответило"
sha=$(next seven); before=$(git rev-parse HEAD); : > "$LOG"
CURL_MODE=fail deploy
check 'откат, в Telegram сказано' '[ "$(git rev-parse HEAD)" = "$before" ] && [ "$(cat "$STATE_DIR/failed")" = "$sha" ] && [ "$(calls "sendMessage")" = 1 ]'

echo "выкладка: сборку убили, а места теперь мало"
before=$(git rev-parse HEAD); sha=$(next eight); : > "$LOG"
DOCKER_MODE=kill deploy
DEPLOY_MIN_FREE_GB=999999999 deploy
check 'всё равно доделывает' '[ "$(git rev-parse HEAD)" = "$sha" ] && [ ! -e "$STATE_DIR/building" ] && [ "$(calls "compose build")" = 2 ]'

echo "выкладка: новый коммит пришёл после убитой сборки"
before=$(git rev-parse HEAD); first=$(next nine); : > "$LOG"
DOCKER_MODE=kill deploy
sha=$(next ten)
DOCKER_MODE=fail deploy
check 'откат на то, что работало, а не на недостроенное' '[ "$(git rev-parse HEAD)" = "$before" ] && [ "$(cat "$STATE_DIR/failed")" = "$sha" ]'
check 'запас цел' '[ "$(calls "image tag proj-rpg-library:latest proj-rpg-library:previous")" = 1 ]'

echo "выкладка: убили посреди отката"
sha=$(next eleven); before=$(git rev-parse HEAD); : > "$LOG"
DOCKER_MODE=fail-kill deploy
check 'пометка «откачен» ещё не стоит' '[ "$(cat "$STATE_DIR/failed" 2>/dev/null)" != "$sha" ] && [ -e "$STATE_DIR/building" ]'
deploy
check 'следующий запуск довёл дело' '[ "$(git rev-parse HEAD)" = "$sha" ] && [ ! -e "$STATE_DIR/building" ]'

echo "выкладка: запись о сборке испорчена"
sha=$(next twelve); before=$(git rev-parse HEAD); : > "$LOG"
echo "$sha " > "$STATE_DIR/building"
deploy
check 'обычная выкладка, файл убран' '[ "$(git rev-parse HEAD)" = "$sha" ] && [ ! -e "$STATE_DIR/building" ]'

echo "выкладка: в библиотеке играют — ждёт"
sha=$(next thirteen); before=$(git rev-parse HEAD); : > "$LOG"
GATE_MODE=wait deploy
GATE_MODE=wait deploy
check 'код не тронут, сборки нет' '[ "$(git rev-parse HEAD)" = "$before" ] && [ "$(calls "compose up")" = 0 ]'
check 'приложение спрошено, срок записан' '[ "$(calls "compose exec")" = 2 ] && [ -s "$STATE_DIR/waiting" ]'
since=$(cat "$STATE_DIR/waiting")
sha2=$(next fourteen)
GATE_MODE=wait deploy
check 'новый коммит срок не сдвигает' '[ "$(cat "$STATE_DIR/waiting")" = "$since" ] && [ "$(git rev-parse HEAD)" = "$before" ]'
deploy
check 'тихо отпустило (приложение не ответило «ждите») — обновился' '[ "$(git rev-parse HEAD)" = "$sha2" ] && [ ! -e "$STATE_DIR/waiting" ]'

echo "выкладка: ожидание — срок и ручной обход"
before=$(git rev-parse HEAD); sha=$(next fifteen); : > "$LOG"
echo $(( $(date +%s) - 20000 )) > "$STATE_DIR/waiting"
GATE_MODE=wait deploy
check 'три часа вышли — ставит без вопроса' '[ "$(git rev-parse HEAD)" = "$sha" ] && [ "$(calls "compose exec")" = 0 ]'
before=$(git rev-parse HEAD); sha=$(next sixteen)
GATE_MODE=wait deploy
touch "$STATE_DIR/now"
GATE_MODE=wait deploy
check 'файл now — ставит сразу и сам исчезает' '[ "$(git rev-parse HEAD)" = "$sha" ] && [ ! -e "$STATE_DIR/now" ]'
before=$(git rev-parse HEAD); sha=$(next seventeen)
GATE_MODE=wait DEPLOY_WAIT_MAX=0 deploy
check 'DEPLOY_WAIT_MAX=0 — не ждёт' '[ "$(git rev-parse HEAD)" = "$sha" ]'
sha=$(next eighteen); : > "$LOG"
DOCKER_MODE=kill GATE_MODE=wait DEPLOY_WAIT_MAX=0 deploy
GATE_MODE=wait deploy
check 'убитую сборку доделывает, не спрашивая' '[ "$(git rev-parse HEAD)" = "$sha" ] && [ ! -e "$STATE_DIR/building" ] && [ "$(calls "compose exec")" = 0 ]'

echo "выкладка: метки SELinux читаются заранее"
line() { grep -n -- "$1" "$LOG" | head -n1 | cut -d: -f1; }
cat > "$T/bin/find" <<'FAKE'
#!/usr/bin/env bash
echo "find $*" >> "$LOG"
case "${FIND_MODE:-}" in hang) exec sleep 60 ;; fail) exit 1 ;; esac
FAKE
chmod +x "$T/bin/find"
sha=$(next warm-one); : > "$LOG"
SECURITY='[name=seccomp,profile=builtin name=selinux]' deploy
check 'после сборки и до остановки, по папке данных и с метками' '[ "$(line "compose build")" -lt "$(line "find $DATA_DIR/ .*%Z")" ] && [ "$(line "^find")" -lt "$(line "compose stop")" ]'
sha=$(next warm-two); : > "$LOG"; t=$SECONDS
FIND_MODE=hang DEPLOY_WARM_MAX=1 SECURITY='[name=selinux]' deploy
check 'обход завис — предел времени, выкладка прошла' '[ "$(calls "^find")" = 1 ] && [ $((SECONDS - t)) -lt 30 ] && [ "$(git rev-parse HEAD)" = "$sha" ] && [ ! -e "$STATE_DIR/building" ] && [ ! -e "$STATE_DIR/failed" ]'
sha=$(next warm-three); : > "$LOG"
FIND_MODE=fail SECURITY='[name=selinux]' deploy
check 'обход упал — выкладка прошла' '[ "$(calls "^find")" = 1 ] && [ "$(git rev-parse HEAD)" = "$sha" ] && [ ! -e "$STATE_DIR/building" ] && [ ! -e "$STATE_DIR/failed" ]'
sha=$(next warm-four); : > "$LOG"
SECURITY='[name=seccomp,profile=builtin]' deploy
check 'Docker без SELinux — диск не читаем' '[ "$(calls "^find")" = 0 ] && [ "$(git rev-parse HEAD)" = "$sha" ]'
sha=$(next warm-five); : > "$LOG"
DEPLOY_WARM_MAX=0 SECURITY='[name=selinux]' deploy
check 'DEPLOY_WARM_MAX=0 — не читаем' '[ "$(calls "^find")" = 0 ] && [ "$(git rev-parse HEAD)" = "$sha" ]'
rm -f "$T/bin/find"

echo "база: снимок перед запуском новой версии"
rm -rf "$STATE_DIR"/db-failed-*; echo old > "$DATA_DIR/library.db"; echo walold > "$DATA_DIR/library.db-wal"
back=$(git rev-parse HEAD); sha=$(next db-one); : > "$LOG"
deploy
check 'снимок: база, журнал и коммит отката' '[ "$(cat "$STATE_DIR/db-before/library.db")" = old ] && [ "$(cat "$STATE_DIR/db-before/library.db-wal")" = walold ] && [ "$(cat "$STATE_DIR/db-before/for")" = "$back" ]'
check 'порядок: сборка, остановка, запуск без сборки' '[ "$(line "compose build")" -lt "$(line "compose stop")" ] && [ "$(line "compose stop")" -lt "$(line "compose up -d --no-build")" ]'
check 'снимок закрыт для чужих, метка запуска убрана' '[ "$(stat -c %a "$STATE_DIR/db-before")" = 700 ] && [ ! -e "$STATE_DIR/started" ] && [ ! -e "$STATE_DIR/db-before.part" ]'
rm -f "$DATA_DIR/library.db-wal"

echo "база: не собралось — база не тронута"
sha=$(next db-two); : > "$LOG"
DOCKER_MODE=fail deploy
check 'сервер не останавливали, снимок прежний' '[ "$(calls "compose stop")" = 0 ] && [ "$(cat "$STATE_DIR/db-before/for")" = "$back" ] && [ "$(cat "$DATA_DIR/library.db")" = old ]'

echo "база: не ответило — база возвращена, база новой версии отложена"
back=$(git rev-parse HEAD); sha=$(next db-three); : > "$LOG"; rm -f "$T/wrote"
NEWDB=new CURL_MODE=fail deploy
check 'на месте база «old»' '[ "$(cat "$DATA_DIR/library.db")" = old ]'
check 'база новой версии отложена' '[ "$(cat "$STATE_DIR"/db-failed-*/library.db)" = new ] && [ "$(ls -d "$STATE_DIR"/db-failed-* | wc -l)" = 1 ]'
check 'остановка и до запуска, и перед откатом; метка убрана' '[ "$(calls "compose stop")" = 2 ] && [ ! -e "$STATE_DIR/started" ] && [ "$(git rev-parse HEAD)" = "$back" ]'
check 'в Telegram сказано про базу' 'grep -q "база возвращена" "$LOG"'

echo "база: убили после запуска — снимок не переснимается"
sha=$(next db-four); rm -f "$T/wrote" "$T/upkilled"; : > "$LOG"
DOCKER_MODE=kill-up NEWDB=new deploy
check 'запуск помечен, снимок «old», в базе уже «new»' '[ -e "$STATE_DIR/started" ] && [ "$(cat "$STATE_DIR/db-before/library.db")" = old ] && [ "$(cat "$DATA_DIR/library.db")" = new ]'
echo newer > "$DATA_DIR/library.db"
deploy
check 'следующий запуск довёл дело, снимок прежний' '[ "$(git rev-parse HEAD)" = "$sha" ] && [ ! -e "$STATE_DIR/started" ] && [ ! -e "$STATE_DIR/building" ] && [ "$(cat "$STATE_DIR/db-before/library.db")" = old ] && [ "$(cat "$DATA_DIR/library.db")" = newer ]'
echo old > "$DATA_DIR/library.db"

echo "база: файла базы нет — выкладка без снимка"
mv "$DATA_DIR/library.db" "$T/library.db.away"; rm -rf "$STATE_DIR/db-before"
sha=$(next db-five)
deploy
check 'обновился, снимка нет, в журнале сказано' '[ "$(git rev-parse HEAD)" = "$sha" ] && [ ! -e "$STATE_DIR/db-before" ] && grep -q "без снимка базы" "$T/out"'
mv "$T/library.db.away" "$DATA_DIR/library.db"

echo "база: откладываем не больше пяти упавших"
rm -rf "$STATE_DIR"/db-failed-*
for i in 1 2 3 4 5 6 7; do mkdir -p "$STATE_DIR/db-failed-000000$i-20260101-00000$i"; touch -d "2026-01-0$i" "$STATE_DIR/db-failed-000000$i-20260101-00000$i"; done
sha=$(next db-six); rm -f "$T/wrote"
NEWDB=new CURL_MODE=fail deploy
check 'осталось пять: самые новые и только что отложенная' '[ "$(ls -d "$STATE_DIR"/db-failed-* | wc -l)" = 5 ] && [ ! -e "$STATE_DIR/db-failed-0000001-20260101-000001" ] && [ ! -e "$STATE_DIR/db-failed-0000002-20260101-000002" ] && [ -e "$STATE_DIR/db-failed-0000007-20260101-000007" ] && ls -d "$STATE_DIR"/db-failed-"${sha:0:7}"-* >/dev/null'
echo old > "$DATA_DIR/library.db"

echo "база: откат не может переложить файл — живая база остаётся на месте"
# mv и mkdir, которые падают на нужных путях: сбой при откладывании живой базы и при создании папки в STATE_DIR
for c in mv mkdir; do
    real=$(command -v "$c")
    printf '#!/usr/bin/env bash\nvar=FAIL_%s\nif [ -n "${!var:-}" ] && [[ "$*" == *"${!var}"* ]]; then exit 1; fi\nexec %s "$@"\n' "$(echo "$c" | tr a-z A-Z)" "$real" > "$T/bin/$c"
    chmod +x "$T/bin/$c"
done
rm -rf "$STATE_DIR"/db-failed-*; echo old > "$DATA_DIR/library.db"
sha=$(next db-seven); rm -f "$T/wrote"
FAIL_MV=.failed- NEWDB=new CURL_MODE=fail deploy
check 'mv упал: на месте база новой версии, лишних файлов нет' '[ "$(cat "$DATA_DIR/library.db")" = new ] && [ ! -e "$DATA_DIR/library.db.restoring" ] && ! ls "$DATA_DIR" | grep -q failed && ! ls -d "$STATE_DIR"/db-failed-* 2>/dev/null'
echo old > "$DATA_DIR/library.db"
sha=$(next db-eight); rm -f "$T/wrote"
FAIL_MKDIR=db-failed NEWDB=new CURL_MODE=fail deploy
check 'mkdir упал: снимок на месте, база новой версии рядом, не потеряна' '[ "$(cat "$DATA_DIR/library.db")" = old ] && [ "$(cat "$DATA_DIR"/library.db.failed-*)" = new ]'
rm -f "$DATA_DIR"/library.db.failed-* "$T/bin/mv" "$T/bin/mkdir"; echo old > "$DATA_DIR/library.db"

# --- Ротация ночного архива (deploy/backup.sh rotate): 7 дней, 4 недели, 12 месяцев
echo "архив хоста: ротация 7/4/12"
R="$T/archives"; mkdir -p "$R"
day=2025-10-14
while [ "$day" != 2026-11-18 ]; do : > "$R/rpg-backup_${day}_0300.tar.gz"; day=$(date -d "$day + 1 day" +%F); done
: > "$R/notes.txt"; : > "$R/rpg-backup_2026-11-17_0300.tar.gz.part"; : > "$R/rpg-backup_2025-01-01_0300.tar.gz.part"
check 'в начале 400 архивов' '[ "$(ls "$R" | grep -c "tar.gz$")" = 400 ]'
rot() { ROTATE_TODAY=2026-11-17 BACKUP_DIR="$R" "$ROOT/deploy/backup.sh" rotate >> "$T/out" 2>&1; }
rot
want="2025-12-31 2026-01-31 2026-02-28 2026-03-31 2026-04-30 2026-05-31 2026-06-30 2026-07-31 2026-08-31 2026-09-30 2026-10-31 2026-11-01 2026-11-08 2026-11-11 2026-11-12 2026-11-13 2026-11-14 2026-11-15 2026-11-16 2026-11-17"
have=$(ls "$R" | grep "tar.gz$" | sed -E 's/rpg-backup_(.{10})_.*/\1/' | tr '\n' ' ')
check 'осталось ровно 20 дат' '[ "$have" = "$(echo $want) " ]'
check 'чужой файл и недописанные .part целы' '[ -e "$R/notes.txt" ] && [ -e "$R/rpg-backup_2026-11-17_0300.tar.gz.part" ] && [ -e "$R/rpg-backup_2025-01-01_0300.tar.gz.part" ]'
rot
check 'повтор ничего лишнего не стирает' '[ "$(ls "$R" | grep -c "tar.gz$")" = 20 ]'
: > "$R/rpg-backup_2026-11-17_0100.tar.gz"; : > "$R/rpg-backup_2026-12-30_0300.tar.gz"
rot
check 'два архива за день — остаётся поздний; «из будущего» не трогаем' '[ ! -e "$R/rpg-backup_2026-11-17_0100.tar.gz" ] && [ -e "$R/rpg-backup_2026-11-17_0300.tar.gz" ] && [ -e "$R/rpg-backup_2026-12-30_0300.tar.gz" ]'
R2="$T/pause"; mkdir -p "$R2"
for d in 2026-10-01 2026-10-02 2026-10-03 2026-10-04 2026-10-05 2026-10-06 2026-10-07; do : > "$R2/rpg-backup_${d}_0300.tar.gz"; done
ROTATE_TODAY=2026-11-17 BACKUP_DIR="$R2" "$ROOT/deploy/backup.sh" rotate >> "$T/out" 2>&1
check 'пауза без новых архивов: семь дневных целы' '[ "$(ls "$R2" | wc -l)" = 7 ]'

# README не обещает файлов, которых нет в репозитории: Dockerfile.* и файлы .github/workflows
check 'README упоминает только существующие Dockerfile.* и workflow' 'for f in $(grep -ohE "Dockerfile\.[a-z]+|\.github/workflows/[a-z-]+\.yml" "$ROOT"/README.md "$ROOT"/README.ru.md "$ROOT"/README.de.md | sort -u); do [ -f "$ROOT/$f" ] || { echo "нет файла $f"; exit 1; }; done'

# Образ службы текста CI не собирает (модели качаются минутами), поэтому смотрим в сам Dockerfile
check 'служба текста прочтёт свой код и после umask 077: права заданы в COPY' 'grep -qE "^COPY --chmod=644 .*server\.py" "$ROOT/ocr/Dockerfile"'

if [ "$failures" -gt 0 ]; then
    echo "Провалов: $failures. Вывод скриптов:"; tail -n 40 "$T/out"
    exit 1
fi
echo "Всё прошло"
